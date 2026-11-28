// A headless race for one outside player (e.g. an LLM over MCP), recorded
// as a list of instructions so it can be replayed exactly later.
//
// The sim is deterministic: the same map, settings, fleet and instructions
// always give the same race, step for step. So a race is saved as a "run
// file": the conditions, plus what the player did and when. LLMs race one
// at a time (each against the same computer boats, in the same weather) and
// their run files are compared afterwards. Replaying a file re-runs the
// race through this same code, which both verifies its result and gives
// the boat's track.
//
// Time only moves when the player calls advance(), so a slow player loses
// nothing by thinking. Controls set between advances take effect from the
// next step.

import type { World } from '../sim/world.ts';
import type { Boat } from '../sim/boat.ts';
import { createEnvironment, type EnvironmentConfig } from '../sim/environment.ts';
import { createRace, startRace, stepRace, STEP_S, type FleetEntry, type Race } from '../sim/race.ts';
import { holdRudder } from './replay.ts';
import { insidePolygon } from '../sim/course.ts';
import { createGameApi, type BoatObservation, type GameApi, type LeaderboardEntry } from '../api/game.ts';
import { createAutopilot } from '../agents/autopilot.ts';

export const RUN_FORMAT = 'sail-run/1';
/** A race that isn't over by now is a DNF (did not finish), seconds. */
export const MAX_RACE_S = 1200;
/** Longest single advance() call, seconds. */
export const MAX_ADVANCE_S = 60;

/** One recorded instruction: what changed, and on which sim step (time = step × 1/60 s). */
export interface RunInstruction {
  step: number;
  /** Race time in seconds, for people reading the file. The step is what counts. */
  t: number;
  rudderDeg?: number;
  trim?: number;
  /** Hold this heading (the rudder steers for it every step); null stops holding. */
  headingDeg?: number | null;
}

export interface RunResult {
  status: 'finished' | 'wrecked' | 'dnf';
  /** Finish time in seconds (finished only). */
  timeS: number | null;
  wrecked: Boat['wrecked'];
  collidedWith: string | null;
  marks: { name: string; timeS: number | null }[];
  /** The step the race ended on, for the replay. */
  endStep: number;
  /** Where every boat ended up, for context (e.g. did it beat Greg?). */
  leaderboard: LeaderboardEntry[];
}

/** Everything needed to replay a race exactly. Stored as JSON in runs/. */
export interface RunFile {
  format: typeof RUN_FORMAT;
  /** Who raced, e.g. the model name. */
  name: string;
  createdAt: string;
  /** The map raced on: its id (file name in maps/; missing in older files), name, and a hash of its data. */
  map: { id?: string; name: string; hash: string };
  environment: EnvironmentConfig;
  fleet: FleetEntry[];
  /** The boat the instructions steer. */
  boatId: string;
  instructions: RunInstruction[];
  result: RunResult;
}

export interface SessionOptions {
  world: World;
  /** The map's id (its file name in maps/). */
  mapId?: string;
  /** Identifies the map data, so runs on different maps aren't compared. */
  mapHash: string;
  environment: EnvironmentConfig;
  /** The fleet; the player's boat must be in it with controller 'external'. */
  fleet: FleetEntry[];
  boatId: string;
  name: string;
}

export interface Controls {
  rudderDeg?: number;
  trim?: number;
  headingDeg?: number | null;
}

/** What the player sees: the game API's observation plus a few extras. */
export interface SessionObservation extends BoatObservation {
  /** The heading being held, if any (set with headingDeg). */
  holdingHeadingDeg: number | null;
  /** How far the boat can sail on its current heading before leaving the race area or hitting land, metres (null: over 2 km). */
  boundaryAheadM: number | null;
  leaderboard: LeaderboardEntry[];
  raceOver: boolean;
}

export interface AdvanceResult {
  /** Seconds actually advanced (less than asked if the race ended or a mark was passed). */
  advancedS: number;
  /** What happened, in order, e.g. "Passed Mark 1 at 41.2 s". */
  events: string[];
  observation: SessionObservation;
}

export interface Session {
  readonly race: Race;
  readonly api: GameApi;
  observe(): SessionObservation;
  setControls(c: Controls): void;
  /** Run the race forward. Stops early when the race ends, and (if stopAtMarks) after passing a mark. */
  advance(seconds: number, stopAtMarks?: boolean): AdvanceResult;
  /** Give up: the run ends as a DNF. */
  retire(): void;
  isOver(): boolean;
  /** The run file for this race so far (complete once isOver()). */
  toRunFile(createdAt?: string): RunFile;
}

export function createSession(opts: SessionOptions): Session {
  const { world, boatId } = opts;
  const entry = opts.fleet.find(f => f.id === boatId);
  if (!entry || entry.controller !== 'external') throw new Error(`Fleet needs boat "${boatId}" with controller "external"`);

  const environment = createEnvironment(world, opts.environment);
  const race = createRace(world, environment, opts.fleet);
  const api = createGameApi(race);
  const boat = race.boats.find(b => b.id === boatId)!;
  const autopilots = opts.fleet.filter(f => f.controller === 'autopilot').map(f => createAutopilot(api, f.id));
  const instructions: RunInstruction[] = [];
  let step = 0;
  let hold: number | null = null;
  let retired = false;

  const over = () => retired || boat.finished || boat.wrecked !== null || step * STEP_S >= MAX_RACE_S;

  /** One fixed sim step: heading hold, computer boats, then physics. */
  function tick(): void {
    if (hold !== null && !boat.wrecked) {
      boat.helm.rudderDeg = holdRudder(boat, hold);
    }
    for (const update of autopilots) update();
    stepRace(race);
    step++;
  }

  function observe(): SessionObservation {
    return {
      ...api.observe(boatId),
      holdingHeadingDeg: hold,
      boundaryAheadM: boundaryAhead(race, boat),
      leaderboard: api.leaderboard(),
      raceOver: over(),
    };
  }

  return {
    race, api, observe,

    setControls(c) {
      if (over()) throw new Error('The race is over');
      const ins: RunInstruction = { step, t: round(step * STEP_S) };
      if (c.headingDeg !== undefined) {
        if (c.headingDeg !== null && !Number.isFinite(c.headingDeg)) throw new Error('headingDeg must be a number or null');
        hold = c.headingDeg === null ? null : ((c.headingDeg % 360) + 360) % 360;
        ins.headingDeg = hold;
      }
      if (c.rudderDeg !== undefined) {
        if (!Number.isFinite(c.rudderDeg)) throw new Error('rudderDeg must be a number');
        if (c.headingDeg === undefined) { hold = null; ins.headingDeg = null; } // steering by hand
        api.setRudder(boatId, c.rudderDeg);
        ins.rudderDeg = boat.helm.rudderDeg;
      }
      if (c.trim !== undefined) {
        if (!Number.isFinite(c.trim)) throw new Error('trim must be a number');
        api.setTrim(boatId, c.trim);
        ins.trim = boat.helm.trim;
      }
      if (Object.keys(ins).length > 2) instructions.push(ins);
    },

    advance(seconds, stopAtMarks = true) {
      if (!(seconds > 0)) throw new Error('seconds must be more than 0');
      const events: string[] = [];
      if (over()) return { advancedS: 0, events: ['The race is over'], observation: observe() };
      startRace(race);
      const startStep = step;
      const steps = Math.round(Math.min(seconds, MAX_ADVANCE_S) / STEP_S);
      const passed = new Map(race.boats.map(b => [b.id, b.nextFeature]));
      const wasWrecked = new Set(race.boats.filter(b => b.wrecked).map(b => b.id));

      for (let i = 0; i < steps && !over(); i++) {
        tick();
        let mine = false;
        for (const b of race.boats) {
          if (b.nextFeature !== passed.get(b.id)) {
            const f = world.course[b.nextFeature - 1];
            events.push(`${b.id === boatId ? 'You' : b.name} passed ${f.name} at ${round(race.time, 1)} s`);
            passed.set(b.id, b.nextFeature);
            if (b.id === boatId) mine = true;
          }
          if (b.wrecked && !wasWrecked.has(b.id)) {
            events.push(`${b.id === boatId ? 'You were' : b.name + ' was'} wrecked (${b.wrecked}${b.collidedWith ? ' with ' + b.collidedWith : ''}) at ${round(race.time, 1)} s`);
            wasWrecked.add(b.id);
          }
        }
        if (mine && stopAtMarks) break;
      }
      if (boat.finished) events.push(`You finished in ${round(boat.endTime!, 2)} s`);
      else if (!boat.wrecked && step * STEP_S >= MAX_RACE_S) events.push(`Time limit (${MAX_RACE_S} s) reached: did not finish`);
      return { advancedS: round((step - startStep) * STEP_S), events, observation: observe() };
    },

    retire() { retired = true; },
    isOver: over,

    toRunFile(createdAt = new Date().toISOString()) {
      return {
        format: RUN_FORMAT,
        name: opts.name,
        createdAt,
        map: { ...(opts.mapId ? { id: opts.mapId } : {}), name: world.name, hash: opts.mapHash },
        environment: opts.environment,
        fleet: opts.fleet,
        boatId,
        instructions: instructions.map(i => ({ ...i })),
        result: {
          status: boat.finished ? 'finished' : boat.wrecked ? 'wrecked' : 'dnf',
          timeS: boat.finished ? round(boat.endTime!, 3) : null,
          wrecked: boat.wrecked,
          collidedWith: boat.collidedWith,
          marks: api.leaderboard().find(r => r.id === boatId)!.marks,
          endStep: step,
          leaderboard: api.leaderboard(),
        },
      };
    },
  };
}

/**
 * Re-run a recorded race from its file: same conditions, same instructions
 * on the same steps. Returns the result it produces now (compare with
 * run.result to verify it) and the boat's track, one point per second.
 */
export function replayRun(run: RunFile, world: World, mapHash: string): {
  result: RunResult; matches: boolean; problems: string[]; track: { t: number; x: number; y: number; headingDeg: number }[];
} {
  const problems: string[] = [];
  if (run.format !== RUN_FORMAT) problems.push(`unknown format "${run.format}"`);
  if (run.map.hash !== mapHash) problems.push('recorded on a different map');

  const session = createSession({ world, mapId: run.map.id, mapHash, environment: run.environment, fleet: run.fleet, boatId: run.boatId, name: run.name });
  const boat = session.race.boats.find(b => b.id === run.boatId)!;
  const byStep = [...run.instructions].sort((a, b) => a.step - b.step);
  const track: { t: number; x: number; y: number; headingDeg: number }[] = [];
  const record = () => track.push({ t: round(session.race.time, 2), x: round(boat.x, 1), y: round(boat.y, 1), headingDeg: round(boat.headingDeg, 1) });
  record();

  let next = 0, step = 0;
  const perSecond = Math.round(1 / STEP_S);
  while (step < run.result.endStep && !session.isOver()) {
    while (next < byStep.length && byStep[next].step <= step) {
      const { rudderDeg, trim, headingDeg } = byStep[next++];
      session.setControls({ rudderDeg, trim, headingDeg });
    }
    session.advance(STEP_S, false);
    step++;
    if (step % perSecond === 0) record();
  }
  if (run.result.status === 'dnf' && !session.isOver()) session.retire();
  record();

  const result = session.toRunFile().result;
  const matches = result.status === run.result.status && result.timeS === run.result.timeS
    && result.wrecked === run.result.wrecked && result.endStep === run.result.endStep;
  if (!matches) problems.push(`replay gives ${describe(result)}, file says ${describe(run.result)}`);
  return { result, matches, problems, track };
}

export function describe(r: RunResult): string {
  if (r.status === 'finished') return `finished in ${r.timeS!.toFixed(2)} s`;
  if (r.status === 'wrecked') return `wrecked (${r.wrecked}${r.collidedWith ? ' with ' + r.collidedWith : ''})`;
  return 'did not finish';
}

/** How far ahead along the boat's heading the race area ends or land begins (null if over 2 km). */
function boundaryAhead(race: Race, boat: Boat): number | null {
  const area = race.world.racecourse;
  if (boat.finished) return null;
  const r = boat.headingDeg * Math.PI / 180;
  for (let d = 0; d <= 2000; d += 5) {
    const x = boat.x + Math.sin(r) * d, y = boat.y - Math.cos(r) * d;
    if ((area && !insidePolygon([x, y], area)) || race.environment.isLand(x, y)) return d;
  }
  return null;
}

const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places;
