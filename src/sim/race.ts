// The race: the fleet of boats, the clock, and who has passed which mark.
// The rules for passing each mark are in course.ts. A boat that hits land,
// leaves the race area before finishing, or touches another boat (wrecks
// included) is wrecked and out of the race. In a collision both boats go.
//
// Time moves in fixed steps (STEP_S), so a race plays out exactly the same
// however fast the screen refreshes, and an LLM driving through the API sees
// the same physics as a human.

import type { World, Point } from './world.ts';
import type { Environment } from './environment.ts';
import { createBoat, type Boat } from './boat.ts';
import { stepBoat, angleDiff } from './physics.ts';
import { coursePassages, crossesPassage, insidePolygon, type Passage } from './course.ts';

export const STEP_S = 1 / 60;
/** Two boats touch when their centres are this close, metres. (An F50 is
 *  about 15 m long and 9 m wide; each boat counts as a circle.) */
export const COLLISION_M = 10;

/** Who is sailing a boat. The sim doesn't care; it's for wiring up input. */
export type Controller = 'keyboard' | 'autopilot' | 'external';

export interface FleetEntry {
  id: string;
  name: string;
  controller: Controller;
}

export interface Race {
  world: World;
  environment: Environment;
  boats: Boat[];
  controllers: Record<string, Controller>;
  /** What counts as passing each course feature (same order as world.course). */
  passages: Passage[];
  /** Seconds since the start. */
  time: number;
  /** False until the race is started, and while paused: nothing moves. */
  running: boolean;
}

export function createRace(world: World, environment: Environment, fleet: FleetEntry[]): Race {
  const ids = new Set<string>();
  for (const e of fleet) {
    if (!e.id || ids.has(e.id)) throw new Error(`Fleet needs unique boat ids (got "${e.id}")`);
    ids.add(e.id);
  }

  const start = world.course.find(f => f.kind === 'start');
  const boats = fleet.map((e, i) => {
    const boat = createBoat(e.id, e.name);
    boat.markTimes = world.course.map(() => null);
    if (start) {
      placeOnLine(boat, start.points[0], start.points[1], (i + 1) / (fleet.length + 1),
        world.course[world.course.indexOf(start) + 1]?.points[0], world.wind.fromDeg);
      boat.nextFeature = world.course.indexOf(start) + 1; // already on the start line
      boat.markTimes[world.course.indexOf(start)] = 0;
    }
    return boat;
  });

  return {
    world, environment, boats,
    passages: coursePassages(world),
    controllers: Object.fromEntries(fleet.map(e => [e.id, e.controller])),
    time: 0,
    running: false,
  };
}

/** Never start closer to the wind than this, degrees (a boat pointing
 *  into the wind is in irons and can't get going). */
const START_OFF_WIND_DEG = 50;

/** Put a boat a fraction t along the line a→b, pointing square to the line,
 *  on the side facing `towards` (the next mark), but bear away to a
 *  close-hauled heading if that points into the wind (`windFromDeg`). */
function placeOnLine(boat: Boat, a: Point, b: Point, t: number, towards?: Point, windFromDeg?: number): void {
  boat.x = a[0] + (b[0] - a[0]) * t;
  boat.y = a[1] + (b[1] - a[1]) * t;
  const lineDeg = Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180 / Math.PI;
  let heading = lineDeg + 90;
  if (towards) {
    const toMark = Math.atan2(towards[0] - boat.x, -(towards[1] - boat.y)) * 180 / Math.PI;
    if (Math.cos((toMark - heading) * Math.PI / 180) < 0) heading += 180;
  }
  if (windFromDeg !== undefined) {
    const off = angleDiff(heading, windFromDeg); // + when the wind is on the starboard side
    if (Math.abs(off) < START_OFF_WIND_DEG) heading = windFromDeg + (off < 0 ? -1 : 1) * START_OFF_WIND_DEG;
  }
  boat.headingDeg = ((heading % 360) + 360) % 360;
  boat.cogDeg = boat.headingDeg;
}

/** Start the race clock, or carry on after a pause. */
export function startRace(race: Race): void {
  race.running = true;
}

export function pauseRace(race: Race): void {
  race.running = false;
}

/**
 * Start again: every boat back on the start line at rest, clock at zero,
 * waiting for startRace().
 * Boats (and their helms) are reset in place, so anything already holding
 * one, like the API's controls or the HUD, keeps working.
 */
export function resetRace(race: Race): void {
  const fleet = race.boats.map(b => ({ id: b.id, name: b.name, controller: race.controllers[b.id] }));
  const fresh = createRace(race.world, race.environment, fleet);
  race.boats.forEach((boat, i) => {
    const { helm, ...rest } = fresh.boats[i];
    Object.assign(boat, rest);
    Object.assign(boat.helm, helm);
  });
  race.time = 0;
  race.running = false;
}

/** Advance the whole race by one fixed step. Does nothing unless running. */
export function stepRace(race: Race): void {
  if (!race.running) return;
  const t = race.time; // conditions at the start of the step
  race.time += STEP_S;
  for (const boat of race.boats) {
    if (boat.wrecked) continue;
    const from: Point = [boat.x, boat.y];
    stepBoat(boat, race.environment, STEP_S, t);
    if (boat.wrecked) continue; // ran aground
    const to: Point = [boat.x, boat.y];
    if (!boat.finished && race.world.racecourse && !insidePolygon(to, race.world.racecourse)) {
      wreck(boat, 'left race area');
      continue;
    }
    const pass = race.passages[boat.nextFeature];
    if (!boat.finished && pass && crossesPassage(from, to, pass)) {
      boat.markTimes[boat.nextFeature] = race.time;
      boat.nextFeature++;
      if (boat.nextFeature >= race.world.course.length) boat.finished = true;
    }
  }
  collide(race.boats);
  for (const boat of race.boats) {
    if ((boat.finished || boat.wrecked) && boat.endTime === null) boat.endTime = race.time;
  }
}

/** Any two boats touching are both wrecked (a wreck that's hit stays a wreck). */
function collide(boats: Boat[]): void {
  for (let i = 0; i < boats.length; i++) {
    for (let j = i + 1; j < boats.length; j++) {
      const a = boats[i], b = boats[j];
      if (a.wrecked && b.wrecked) continue;
      if (Math.hypot(a.x - b.x, a.y - b.y) >= COLLISION_M) continue;
      for (const [boat, other] of [[a, b], [b, a]]) {
        if (boat.wrecked) continue;
        wreck(boat, 'collision');
        boat.collidedWith = other.id;
      }
    }
  }
}

export function wreck(boat: Boat, reason: NonNullable<Boat['wrecked']>): void {
  boat.wrecked = reason;
  boat.speedKn = 0;
  boat.sogKn = 0;
}

/**
 * The fleet in race order, right now: finishers by finishing time, then
 * boats still racing by marks passed and how close they are to the next
 * one, then wrecks (furthest along first).
 */
/** Race order: finishers by time, then by progress round the course, then wrecks. */
export function standings(race: Race, boats: Boat[] = race.boats): Boat[] {
  const toGo = (b: Boat) => {
    const aim = race.passages[b.nextFeature]?.aim;
    return aim ? Math.hypot(aim[0] - b.x, aim[1] - b.y) : 0;
  };
  const group = (b: Boat) => (b.finished ? 0 : b.wrecked ? 2 : 1);
  return [...boats].sort((a, b) =>
    group(a) - group(b)
    || (a.finished && b.finished ? a.endTime! - b.endTime! : 0)
    || b.nextFeature - a.nextFeature
    || (a.wrecked && b.wrecked ? a.endTime! - b.endTime! : toGo(a) - toGo(b)));
}

export function findBoat(race: Race, id: string): Boat {
  const boat = race.boats.find(b => b.id === id);
  if (!boat) throw new Error(`No boat with id "${id}"`);
  return boat;
}
