import { describe as group, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { TEST_CONFIG } from './testConfig.ts';
import { createWorld, type MapData } from '../src/sim/world.ts';
import { angleDiff } from '../src/sim/physics.ts';
import type { FleetEntry } from '../src/sim/race.ts';
import { createSession, replayRun, type Session } from '../src/runs/session.ts';
import { createReplayer } from '../src/runs/replay.ts';
import { createEnvironment } from '../src/sim/environment.ts';
import { createRace, resetRace, startRace, stepRace } from '../src/sim/race.ts';
import { createGameApi } from '../src/api/game.ts';
import { createAutopilot } from '../src/agents/autopilot.ts';

const world = createWorld(JSON.parse(readFileSync(new URL('../maps/fremantle.json', import.meta.url), 'utf8')) as MapData);
const fleet: FleetEntry[] = [
  { id: 'llm', name: 'Test LLM', controller: 'external' },
  { id: 'greg', name: 'Greg', controller: 'autopilot' },
];
const newSession = () => createSession({ world, mapHash: 'test', environment: TEST_CONFIG, fleet, boatId: 'llm', name: 'Test LLM' });

/** Plays like a simple LLM would: look, pick a heading and trim, advance a few seconds. */
function sail(s: Session, maxCalls = 400): void {
  for (let i = 0; i < maxCalls && !s.isOver(); i++) {
    const o = s.observe();
    if (!o.nextMark) break;
    let heading = o.nextMark.bearingDeg;
    const off = angleDiff(o.wind.fromDeg, heading);
    if (Math.abs(off) < 45) heading = o.wind.fromDeg - (Math.sign(o.wind.trueWindAngleDeg) || 1) * 45;
    const twa = Math.abs(angleDiff(o.wind.fromDeg, heading));
    s.setControls({ headingDeg: heading, trim: Math.max(0, Math.min(1, 1 - (twa - 40) / 120)) });
    s.advance(3);
  }
}

group('race sessions and run files', () => {
  it('waits for the first advance, then moves', () => {
    const s = newSession();
    expect(s.observe().raceRunning).toBe(false);
    s.setControls({ headingDeg: 90, trim: 0.5 });
    const r = s.advance(5);
    expect(r.advancedS).toBeCloseTo(5, 5);
    expect(r.observation.time).toBeCloseTo(5, 1);
    expect(r.observation.speedKn).toBeGreaterThan(1);
  });

  it('records instructions and replays to exactly the same result', () => {
    const s = newSession();
    sail(s);
    if (!s.isOver()) s.retire();
    const run = JSON.parse(JSON.stringify(s.toRunFile('2026-01-01T00:00:00Z')));
    expect(run.instructions.length).toBeGreaterThan(10);

    const replay = replayRun(run, world, 'test');
    expect(replay.problems).toEqual([]);
    expect(replay.matches).toBe(true);
    expect(replay.result).toEqual(run.result);
    // The track ends where the boat did.
    const boat = s.race.boats[0];
    expect(replay.track.at(-1)).toMatchObject({ x: Math.round(boat.x * 10) / 10, y: Math.round(boat.y * 10) / 10 });
  });

  it('catches a run file whose result was edited', () => {
    const s = newSession();
    s.setControls({ headingDeg: 80, trim: 0.5 });
    s.advance(20);
    s.retire();
    const run = s.toRunFile();
    run.result = { ...run.result, status: 'finished', timeS: 1 };
    const replay = replayRun(run, world, 'test');
    expect(replay.matches).toBe(false);
    expect(replay.problems.join()).toMatch(/replay gives/);
  });

  it('stops advancing at a mark and at the end of the race', () => {
    const s = newSession();
    let stoppedAtMark = false;
    for (let i = 0; i < 300 && !s.isOver(); i++) {
      const o = s.observe();
      if (!o.nextMark) break;
      let heading = o.nextMark.bearingDeg;
      if (Math.abs(angleDiff(o.wind.fromDeg, heading)) < 45) heading = o.wind.fromDeg - (Math.sign(o.wind.trueWindAngleDeg) || 1) * 45;
      s.setControls({ headingDeg: heading, trim: 0.6 });
      const r = s.advance(60);
      if (r.events.some(e => e.startsWith('You passed')) && r.advancedS < 60 && !s.isOver()) stoppedAtMark = true;
    }
    expect(stoppedAtMark).toBe(true);
    expect(() => s.isOver() && s.setControls({ trim: 1 })).toThrow(/over/);
  });

  it('only lets the external boat be steered, and validates inputs', () => {
    expect(() => createSession({ world, mapHash: 't', environment: TEST_CONFIG, fleet, boatId: 'greg', name: 'x' })).toThrow(/external/);
    const s = newSession();
    expect(() => s.setControls({ rudderDeg: NaN })).toThrow();
    s.setControls({ rudderDeg: 90 });
    expect(s.observe().rudderDeg).toBe(35);
    expect(s.observe().holdingHeadingDeg).toBeNull();
  });
});

group('closest approach', () => {
  it('predicts two boats closing head-on', () => {
    const s = newSession();
    const [me, greg] = s.race.boats;
    Object.assign(me, { x: 0, y: 0, sogKn: 10, cogDeg: 90 });
    Object.assign(greg, { x: 200, y: 5, sogKn: 10, cogDeg: 270 });
    const g = s.api.observe('llm').otherBoats[0];
    // 200 m apart closing at 20 kn (10.3 m/s): meet in about 19.4 s, 5 m apart.
    expect(g.closestApproach.distanceM).toBeCloseTo(5, 0);
    expect(g.closestApproach.inS).toBeCloseTo(200 / (20 * 1852 / 3600), 0);
  });
});

group('watching a run in the app', () => {
  it('replays the recorded race the same way, and again after a reset', () => {
    const s = newSession();
    sail(s, 60); // a couple of minutes of racing
    s.retire();
    const run = s.toRunFile();

    // What main.ts does: a plain race, the replayer, Greg's autopilot.
    const race = createRace(world, createEnvironment(world, run.environment), run.fleet);
    const api = createGameApi(race);
    const replay = createReplayer(race, run);
    const greg = createAutopilot(api, 'greg');
    const sailTo = (steps: number) => {
      startRace(race);
      for (let i = 0; i < steps; i++) { replay.update(); greg(); stepRace(race); }
    };
    const recorded = s.race.boats.map(b => ({ id: b.id, x: b.x, y: b.y, next: b.nextFeature, wrecked: b.wrecked }));
    const now = () => race.boats.map(b => ({ id: b.id, x: b.x, y: b.y, next: b.nextFeature, wrecked: b.wrecked }));

    sailTo(run.result.endStep);
    expect(now()).toEqual(recorded);
    expect(replay.retired()).toBe(run.result.status === 'dnf');

    resetRace(race);
    sailTo(run.result.endStep);
    expect(now()).toEqual(recorded);
  });
});

group('ghosts', () => {
  it('sail each saved run exactly as recorded, frozen where it ended, and restart on reset', async () => {
    const { createGhosts } = await import('../src/runs/ghosts.ts');
    const s = newSession();
    sail(s, 30);
    s.retire();
    const run = s.toRunFile();
    const ghosts = createGhosts(world, [{ file: 'test-run', run }, { file: 'again', run }]);
    expect(ghosts.boats.map(b => b.id)).toEqual(['ghost:test-run', 'ghost:again']);
    expect(ghosts.boats.map(b => b.name)).toEqual(['Test LLM', 'Test LLM 2']);

    for (let i = 0; i < run.result.endStep + 300; i++) ghosts.step(); // runs on past the end: stays put
    const recorded = s.race.boats.find(b => b.id === 'llm')!;
    for (const g of ghosts.boats) expect({ x: g.x, y: g.y, wrecked: g.wrecked }).toEqual({ x: recorded.x, y: recorded.y, wrecked: recorded.wrecked });

    ghosts.reset();
    expect(ghosts.boats[0].markTimes.filter(t => t !== null)).toHaveLength(1); // just the start
    const start = createSession({ world, mapHash: 't', environment: TEST_CONFIG, fleet, boatId: 'llm', name: 'x' }).race.boats[0];
    expect([ghosts.boats[0].x, ghosts.boats[0].y]).toEqual([start.x, start.y]);
  });
});
