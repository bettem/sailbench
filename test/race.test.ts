import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { TEST_CONFIG } from './testConfig.ts';
import { createWorld, type MapData } from '../src/sim/world.ts';
import { createEnvironment, type Environment } from '../src/sim/environment.ts';
import { createBoat } from '../src/sim/boat.ts';
import { polarSpeedKn, optimalTrim, stepBoat, angleDiff } from '../src/sim/physics.ts';
import { createRace, resetRace, startRace, stepRace, standings, STEP_S, type FleetEntry } from '../src/sim/race.ts';
import { formatRaceTime } from '../src/ui/format.ts';
import { createGameApi } from '../src/api/game.ts';
import { createAutopilot } from '../src/agents/autopilot.ts';
import { coursePassages, crossesPassage } from '../src/sim/course.ts';
import type { Point } from '../src/sim/world.ts';

const mapData: MapData = JSON.parse(readFileSync(new URL('../maps/fremantle.json', import.meta.url), 'utf8'));
const config = TEST_CONFIG;
const world = createWorld(mapData);
const environment = createEnvironment(world, config);

/** Steady wind from the north and no current, no land: for clean physics checks. */
const calm: Environment = {
  seed: 0,
  settings: {
    wind: { directionVariationDeg: 0, speedVariation: 0, featureSizeM: 1, changePeriodS: 1, driftFraction: 0 },
    current: { maxKn: 0, featureSizeM: 1, shoreDampingM: 0, changePeriodS: 1 },
  },
  windAt: () => ({ fromDeg: 0, speedKn: 15 }),
  windVectorAt: () => ({ x: 0, y: 15 }),
  currentAt: () => ({ setDeg: 0, driftKn: 0 }),
  currentVectorAt: () => ({ x: 0, y: 0 }),
  distanceToShore: () => Infinity,
  isLand: () => false,
};
const run = (seconds: number, step: () => void) => { for (let t = 0; t < seconds; t += STEP_S) step(); };

const fleet: FleetEntry[] = [
  { id: 'p', name: 'You', controller: 'keyboard' },
  { id: 'a', name: 'A', controller: 'autopilot' },
  { id: 'b', name: 'B', controller: 'autopilot' },
];
/** The game's set-up: you and one computer helmsman. */
const duo: FleetEntry[] = fleet.slice(0, 2);

describe('physics', () => {
  it('cannot sail head to wind, and is fastest reaching', () => {
    expect(polarSpeedKn(0, 15)).toBe(0);
    expect(polarSpeedKn(20, 15)).toBe(0);
    expect(polarSpeedKn(110, 15)).toBeGreaterThan(polarSpeedKn(45, 15));
    expect(polarSpeedKn(110, 15)).toBeGreaterThan(polarSpeedKn(180, 15));
    expect(polarSpeedKn(-90, 15)).toBe(polarSpeedKn(90, 15)); // either tack
  });

  it('wants the sail in upwind and out downwind', () => {
    expect(optimalTrim(40)).toBe(1);
    expect(optimalTrim(-170)).toBe(0);
  });

  it('speeds up on a reach with good trim, and goes nowhere in irons', () => {
    const reach = createBoat('r', 'R', 0, 0, 90);
    reach.helm.trim = optimalTrim(90);
    const irons = createBoat('i', 'I', 0, 0, 0);
    run(20, () => { stepBoat(reach, calm, STEP_S); stepBoat(irons, calm, STEP_S); });
    expect(reach.speedKn).toBeGreaterThan(25);
    expect(reach.x).toBeGreaterThan(100); // moved east
    expect(irons.speedKn).toBe(0);
  });

  it('bad trim is slower than good trim', () => {
    const good = createBoat('g', 'G', 0, 0, 90), bad = createBoat('b', 'B', 0, 0, 90);
    good.helm.trim = optimalTrim(90);
    bad.helm.trim = 1;
    run(20, () => { stepBoat(good, calm, STEP_S); stepBoat(bad, calm, STEP_S); });
    expect(good.speedKn).toBeGreaterThan(bad.speedKn + 3);
  });

  it('positive rudder turns to starboard', () => {
    const boat = createBoat('t', 'T', 0, 0, 90);
    run(10, () => stepBoat(boat, calm, STEP_S)); // get moving
    const before = boat.headingDeg;
    boat.helm.rudderDeg = 20;
    run(1, () => stepBoat(boat, calm, STEP_S));
    expect(angleDiff(boat.headingDeg, before)).toBeGreaterThan(5);
  });

  it('the current carries a stopped boat', () => {
    const drifting = { ...calm, currentVectorAt: () => ({ x: 1, y: 0 }) };
    const boat = createBoat('d', 'D', 0, 0, 0); // in irons: no speed of its own
    run(10, () => stepBoat(boat, drifting, STEP_S));
    expect(boat.x).toBeCloseTo(10 * 1852 / 3600, 0);
  });

  it('is wrecked on hitting the shore', () => {
    const shore = { ...calm, distanceToShore: (x: number) => (x < 50 ? 100 : 0), isLand: (x: number) => x >= 50 };
    const boat = createBoat('s', 'S', 0, 0, 90);
    boat.helm.trim = optimalTrim(90);
    run(30, () => stepBoat(boat, shore, STEP_S));
    expect(boat.x).toBeLessThan(50);
    expect(boat.speedKn).toBe(0);
    expect(boat.wrecked).toBe('aground');
    const x = boat.x;
    boat.helm.rudderDeg = 35;
    run(5, () => stepBoat(boat, shore, STEP_S));
    expect(boat.x).toBe(x); // wrecks never move again
  });
});

describe('race', () => {
  it('lines the fleet up on the start line, pointing at the course', () => {
    const race = createRace(world, environment, fleet);
    const [a, b] = world.course[0].points;
    for (const boat of race.boats) {
      // On the line: cross product with the line direction is ~0.
      const cross = (b[0] - a[0]) * (boat.y - a[1]) - (b[1] - a[1]) * (boat.x - a[0]);
      expect(Math.abs(cross) / Math.hypot(b[0] - a[0], b[1] - a[1])).toBeLessThan(1);
      expect(boat.speedKn).toBe(0);
      expect(boat.nextFeature).toBe(1);
    }
    expect(new Set(race.boats.map(b => `${b.x},${b.y}`)).size).toBe(fleet.length); // spread out
  });

  it('rejects duplicate boat ids', () => {
    expect(() => createRace(world, environment, [fleet[0], fleet[0]])).toThrow(/unique/);
  });

  it('wrecks a boat that leaves the race area', () => {
    const race = createRace(world, environment, fleet);
    startRace(race);
    const boat = race.boats[0];
    // Point it at the nearest edge of the race area and let it sail.
    boat.headingDeg = 270;
    boat.helm.trim = optimalTrim(angleDiff(world.wind.fromDeg, 270));
    run(300, () => stepRace(race));
    expect(boat.wrecked).toBe('left race area');
    expect(boat.speedKn).toBe(0);
  });

  it('the autopilot passes every feature in order, by the rules, without wrecking', () => {
    const race = createRace(world, environment, duo);
    startRace(race);
    const api = createGameApi(race);
    const bot = createAutopilot(api, 'a');
    const a = race.boats[1];
    const order: number[] = [];
    for (let t = 0; t < 900 && !a.finished && !a.wrecked; t += STEP_S) {
      bot();
      stepRace(race);
      if (order.at(-1) !== a.nextFeature) order.push(a.nextFeature);
    }
    expect(a.finished).toBe(true);
    expect(a.wrecked).toBeNull();
    expect(order).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('race clock', () => {
  it('waits on the start line until started, and stops when paused', () => {
    const race = createRace(world, environment, fleet);
    const api = createGameApi(race);
    const boat = race.boats[0], at = [boat.x, boat.y];
    run(5, () => stepRace(race));
    expect(race.time).toBe(0);
    expect([boat.x, boat.y]).toEqual(at);
    expect(api.observe('p').raceRunning).toBe(false);

    api.start();
    run(5, () => stepRace(race));
    expect(race.time).toBeCloseTo(5, 1);
    api.pause();
    const paused = race.time;
    run(5, () => stepRace(race));
    expect(race.time).toBe(paused);

    resetRace(race);
    expect(race.running).toBe(false);
    expect(race.time).toBe(0);
  });

  it('records each boat’s time when it finishes or is wrecked', () => {
    const race = createRace(world, environment, fleet);
    startRace(race);
    const api = createGameApi(race);
    const bot = createAutopilot(api, 'a');
    race.boats[0].headingDeg = 270; // the player sails out of the race area
    race.boats[0].helm.trim = 0.3;
    for (let t = 0; t < 900 && !race.boats[1].finished; t += STEP_S) { bot(); stepRace(race); }
    const [player, a] = race.boats;
    expect(player.wrecked).toBe('left race area');
    expect(player.endTime).toBeGreaterThan(0);
    expect(a.finished).toBe(true);
    expect(a.endTime).toBeGreaterThan(player.endTime!);
    expect(api.observe('a').finishTimeS).toBeCloseTo(a.endTime!, 1);
    expect(api.observe('p').finishTimeS).toBeNull(); // wrecked, not finished
    const end = a.endTime;
    run(5, () => stepRace(race));
    expect(a.endTime).toBe(end); // doesn't keep counting
  });

  it('records split times at each mark and ranks the fleet live', () => {
    const race = createRace(world, environment, duo);
    startRace(race);
    const api = createGameApi(race);
    const bot = createAutopilot(api, 'a');
    const [player, a] = race.boats;
    player.headingDeg = 270; // the player sails out and wrecks
    player.helm.trim = 0.3;
    let aheadWhileRacing = false;
    for (let t = 0; t < 900 && !a.finished; t += STEP_S) {
      bot();
      stepRace(race);
      if (!a.finished && a.nextFeature > 1 && standings(race)[0] === a) aheadWhileRacing = true;
    }
    const times = a.markTimes.slice(1) as number[];
    expect(times.every(t => t !== null)).toBe(true);
    expect([...times].sort((x, y) => x - y)).toEqual(times); // passed in order
    expect(times.at(-1)).toBe(a.endTime); // finish split = finish time
    expect(aheadWhileRacing).toBe(true);

    const board = api.leaderboard();
    expect(board.map(r => r.id)).toEqual(['a', 'p']);
    expect(board[0]).toMatchObject({ position: 1, status: 'finished' });
    expect(board[1]).toMatchObject({ position: 2, status: 'wrecked' });
    expect(board[0].marks.map(m => m.name)).toEqual(['Mark 1', 'Leeward gate', 'Windward gate', 'Finish']);
    expect(board[1].marks.every(m => m.timeS === null)).toBe(player.nextFeature === 1);
    expect(JSON.parse(JSON.stringify(board))).toEqual(board);
  });

  it('formats race times', () => {
    expect(formatRaceTime(0)).toBe('00:00.0');
    expect(formatRaceTime(83.46)).toBe('01:23.4');
    expect(formatRaceTime(600)).toBe('10:00.0');
  });
});

describe('course rules', () => {
  const passages = coursePassages(world);
  const course = world.course;

  it('rounds Mark 1 to port (the course turns left there)', () => {
    expect(course[1].kind).toBe('mark');
    expect(passages[1].rounding).toBe('port');
    expect(passages[2].rounding).toBeNull(); // gates: sail between
  });

  it('only counts going round the outside of a mark', () => {
    const m = course[1].points[0];
    const out = passages[1].aim; // just outside the mark, on the rounding side
    const dx = out[0] - m[0], dy = out[1] - m[1];
    const across: Point = [-dy, dx]; // along the rounding line's crossing direction
    const pass = (from: Point, to: Point) => crossesPassage(from, to, passages[1]);
    const a: Point = [out[0] - across[0], out[1] - across[1]];
    const b: Point = [out[0] + across[0], out[1] + across[1]];
    // Outside the mark: one direction counts, the other doesn't.
    expect(pass(a, b) !== pass(b, a)).toBe(true);
    // Inside the mark (cutting the corner): neither direction counts.
    const ia: Point = [m[0] - dx - across[0], m[1] - dy - across[1]];
    const ib: Point = [m[0] - dx + across[0], m[1] - dy + across[1]];
    expect(pass(ia, ib) || pass(ib, ia)).toBe(false);
  });

  it('only counts going between the ends of a gate, in the direction of the course', () => {
    const [a, b] = course[2].points;
    const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const n = passages[2].normal;
    const k = 20 / Math.hypot(n[0], n[1]);
    const before: Point = [mid[0] - n[0] * k, mid[1] - n[1] * k];
    const after: Point = [mid[0] + n[0] * k, mid[1] + n[1] * k];
    expect(crossesPassage(before, after, passages[2])).toBe(true);
    expect(crossesPassage(after, before, passages[2])).toBe(false); // backwards
    // Past the end of the gate, not between the buoys.
    const shift: Point = [(b[0] - a[0]) * 3, (b[1] - a[1]) * 3];
    expect(crossesPassage([before[0] + shift[0], before[1] + shift[1]], [after[0] + shift[0], after[1] + shift[1]], passages[2])).toBe(false);
  });

  it("doesn't let a boat skip ahead by crossing a later line", () => {
    const race = createRace(world, environment, fleet);
    startRace(race);
    const boat = race.boats[0];
    // Teleport to just before the finish line and sail across it.
    const fin = race.passages[4];
    const mid: Point = [(fin.a[0] + fin.b[0]) / 2, (fin.a[1] + fin.b[1]) / 2];
    const k = 30 / Math.hypot(fin.normal[0], fin.normal[1]);
    boat.x = mid[0] - fin.normal[0] * k;
    boat.y = mid[1] - fin.normal[1] * k;
    boat.headingDeg = Math.atan2(fin.normal[0], -fin.normal[1]) * 180 / Math.PI;
    boat.speedKn = 20;
    run(4, () => stepRace(race));
    expect(boat.nextFeature).toBe(1); // still needs Mark 1
    expect(boat.finished).toBe(false);
  });
});

describe('game API', () => {
  it('observes a boat as plain JSON', () => {
    const api = createGameApi(createRace(world, environment, fleet));
    const o = api.observe('p');
    expect(JSON.parse(JSON.stringify(o))).toEqual(o);
    expect(o.nextMark?.name).toBe('Mark 1');
    expect(o.nextMark?.rounding).toBe('port');
    expect(o.wrecked).toBeNull();
    expect(api.course().features.map(f => f.rounding)).toEqual([null, 'port', null, null, null]);
    expect(o.wind.speedKn).toBeGreaterThan(0);
    expect(api.listBoats().map(b => b.controller)).toEqual(['keyboard', 'autopilot', 'autopilot']);
  });

  it('controls one boat without touching the others', () => {
    const race = createRace(world, environment, fleet);
    const api = createGameApi(race);
    api.setRudder('a', 99);
    api.setTrim('a', 0.9);
    expect(api.observe('a').rudderDeg).toBe(35);
    expect(api.observe('a').trim).toBe(0.9);
    expect(api.observe('p').rudderDeg).toBe(0);
    expect(() => api.observe('nope')).toThrow(/nope/);
  });
});

describe('resetRace', () => {
  it('puts every boat back on the start line, keeping the same objects', () => {
    const race = createRace(world, environment, fleet);
    startRace(race);
    const api = createGameApi(race);
    const start = race.boats.map(b => ({ x: b.x, y: b.y, headingDeg: b.headingDeg }));
    const boat = race.boats[0], helm = boat.helm, controls = api.controls('p');
    controls.setRudder(20);
    controls.setTrim(0.9);
    run(30, () => stepRace(race));

    resetRace(race);
    expect(race.time).toBe(0);
    expect(race.boats[0]).toBe(boat);
    expect(boat.helm).toBe(helm);
    expect(race.boats.map(b => ({ x: b.x, y: b.y, headingDeg: b.headingDeg }))).toEqual(start);
    expect(boat.speedKn).toBe(0);
    expect(api.observe('p')).toMatchObject({ rudderDeg: 0, trim: 0.5, finished: false });
    controls.setRudder(-10); // controls made before the reset still work
    expect(boat.helm.rudderDeg).toBe(-10);
  });
});

describe('collisions', () => {
  /** A started race with the player and boat 'a' placed by hand. */
  const setup = () => {
    const race = createRace(world, environment, fleet);
    startRace(race);
    const [p, a, b] = race.boats;
    b.x = p.x + 300; b.y = p.y; // well out of the way
    return { race, p, a, b };
  };

  it('wrecks both boats when they touch, and records who hit whom', () => {
    const { race, p, a, b } = setup();
    a.x = p.x + 30; a.y = p.y;
    p.headingDeg = 90; a.headingDeg = 270; // head-on
    p.speedKn = a.speedKn = 20;
    run(3, () => stepRace(race));
    expect(p.wrecked).toBe('collision');
    expect(a.wrecked).toBe('collision');
    expect(p.collidedWith).toBe('a');
    expect(a.collidedWith).toBe('p');
    expect(p.endTime).toBe(a.endTime);
    expect(b.wrecked).not.toBe('collision');
    expect(createGameApi(race).observe('p')).toMatchObject({ wrecked: 'collision', collidedWith: 'a' });
  });

  it('wrecks a boat that sails into a wreck', () => {
    const { race, p, a } = setup();
    a.x = p.x + 30; a.y = p.y;
    a.wrecked = 'aground'; a.endTime = 0;
    p.headingDeg = 90; p.speedKn = 20;
    run(3, () => stepRace(race));
    expect(p.wrecked).toBe('collision');
    expect(p.collidedWith).toBe('a');
    expect(a.wrecked).toBe('aground'); // already a wreck: unchanged
  });

  it('leaves boats alone that pass close without touching', () => {
    const { race, p, a } = setup();
    a.x = p.x + 40; a.y = p.y - 15; // 15 m apart sideways
    p.headingDeg = a.headingDeg = 90;
    p.speedKn = a.speedKn = 20;
    run(1, () => stepRace(race));
    expect(p.wrecked).not.toBe('collision');
    expect(a.wrecked).not.toBe('collision');
  });
});
