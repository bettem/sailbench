// The game API: everything a player can see and do, by boat id.
//
// This is the boundary an MCP server will wrap for LLM players: every input
// and output is plain JSON (numbers, strings, booleans), there's nothing
// here a human gets that an LLM doesn't, and the keyboard, HUD and
// autopilot all go through it too.

import type { Race, Controller } from '../sim/race.ts';
import { findBoat, startRace, pauseRace, standings } from '../sim/race.ts';
import { createControls, type Controls } from './controls.ts';
import { compassPoint } from '../sim/world.ts';
import { centreOf, type Side } from '../sim/course.ts';
import { KNOT } from '../sim/physics.ts';
import type { Boat } from '../sim/boat.ts';

export interface BoatSummary {
  id: string;
  name: string;
  controller: Controller;
}

/** What one boat can observe right now. All angles are degrees clockwise
 *  from north; positions are metres with x east and y SOUTH. */
export interface BoatObservation {
  id: string;
  name: string;
  /** Seconds since the start. */
  time: number;
  /** False before the start and while paused: nothing moves. */
  raceRunning: boolean;
  position: { x: number; y: number };
  headingDeg: number;
  /** Speed through the water. */
  speedKn: number;
  /** Speed and direction over the ground, including the current. */
  speedOverGroundKn: number;
  courseOverGroundDeg: number;
  rudderDeg: number;
  /** 0 = sheet fully eased, 1 = sheeted all the way in. */
  trim: number;
  /** True wind at the boat. trueWindAngleDeg is relative to the bow:
   *  positive = from starboard, negative = from port. */
  wind: { fromDeg: number; fromCompass: string; speedKn: number; trueWindAngleDeg: number };
  /** Water current at the boat: flowing towards setDeg at driftKn. */
  current: { setDeg: number; driftKn: number };
  /** The next course feature to pass, or null once finished or wrecked. */
  nextMark: {
    index: number;
    kind: string;
    name: string;
    /** Centre of the feature (for lines and gates, the middle). */
    position: { x: number; y: number };
    /** Marks: leave the buoy on this side of the boat. Null for lines and gates (sail between the ends). */
    rounding: Side | null;
    /** A good point to sail for: the middle of a line or gate, or just
     *  outside a mark on the side you must pass it. Bearing and distance are to here. */
    aim: { x: number; y: number };
    bearingDeg: number;
    distanceM: number;
  } | null;
  finished: boolean;
  /** This boat's race time in seconds, once finished; otherwise null. */
  finishTimeS: number | null;
  /** Why the boat is wrecked (hit land, left the race area, or touched
   *  another boat), or null. Wrecks can't move. */
  wrecked: 'aground' | 'left race area' | 'collision' | null;
  /** For a collision: the id of the boat it hit. */
  collidedWith: string | null;
  /** Every other boat, nearest first. Touching one (wrecks included) wrecks both. */
  otherBoats: {
    id: string;
    name: string;
    position: { x: number; y: number };
    headingDeg: number;
    speedKn: number;
    /** From this boat to the other. */
    bearingDeg: number;
    distanceM: number;
    wrecked: boolean;
    /**
     * If both boats hold their current course and speed over the ground for
     * the next 20 s: how close they get, and when. Under 10 m is a collision.
     */
    closestApproach: { distanceM: number; inS: number };
  }[];
}

/** One row of the live leaderboard. */
export interface LeaderboardEntry {
  position: number;
  id: string;
  name: string;
  status: 'racing' | 'finished' | 'wrecked';
  /** Race time each mark (after the start) was passed, in course order; null = not yet. */
  marks: { name: string; timeS: number | null }[];
}

/** The course, for planning a route. Positions are metres (x east, y south). */
export interface CourseInfo {
  /** In sailing order. Start, gate and finish have two points (the ends); a mark has one. */
  features: { index: number; kind: string; name: string; points: { x: number; y: number }[]; rounding: Side | null }[];
  /** Boats must stay inside this polygon until they finish, or they're wrecked. Null = no limit. */
  raceArea: { x: number; y: number }[] | null;
}

export interface GameApi {
  listBoats(): BoatSummary[];
  observe(boatId: string): BoatObservation;
  course(): CourseInfo;
  /** Every boat in race order right now, with its time at each mark. */
  leaderboard(): LeaderboardEntry[];
  /** Start the race (or resume after a pause). */
  start(): void;
  pause(): void;
  setRudder(boatId: string, angleDeg: number): void;
  setTrim(boatId: string, trim: number): void;
  /** The rudder and trim controls for one boat. */
  controls(boatId: string): Controls;
  /** Whether a point (metres) is open water: not land. (Islands can be inside the race area.) */
  isWater(x: number, y: number): boolean;
}

const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places;

export function createGameApi(race: Race): GameApi {
  const controls = (id: string) => createControls(findBoat(race, id).helm);

  return {
    listBoats() {
      return race.boats.map(b => ({ id: b.id, name: b.name, controller: race.controllers[b.id] }));
    },

    observe(id) {
      const b = findBoat(race, id);
      const env = race.environment;
      const wind = env.windAt(b.x, b.y, race.time);
      const current = env.currentAt(b.x, b.y, race.time);
      const f = race.world.course[b.nextFeature];
      const pass = race.passages[b.nextFeature];
      let nextMark: BoatObservation['nextMark'] = null;
      if (f && pass && !b.finished && !b.wrecked) {
        const [cx, cy] = centreOf(f.points);
        const [ax, ay] = pass.aim;
        nextMark = {
          index: b.nextFeature, kind: f.kind, name: f.name,
          position: { x: round(cx, 1), y: round(cy, 1) },
          rounding: pass.rounding,
          aim: { x: round(ax, 1), y: round(ay, 1) },
          bearingDeg: round((Math.atan2(ax - b.x, -(ay - b.y)) * 180 / Math.PI + 360) % 360, 1),
          distanceM: round(Math.hypot(ax - b.x, ay - b.y), 1),
        };
      }
      return {
        id: b.id, name: b.name, time: round(race.time), raceRunning: race.running,
        position: { x: round(b.x, 1), y: round(b.y, 1) },
        headingDeg: round(b.headingDeg, 1),
        speedKn: round(b.speedKn),
        speedOverGroundKn: round(b.sogKn),
        courseOverGroundDeg: round(b.cogDeg, 1),
        rudderDeg: round(b.helm.rudderDeg, 1),
        trim: round(b.helm.trim, 3),
        wind: {
          fromDeg: round(wind.fromDeg, 1), fromCompass: compassPoint(wind.fromDeg),
          speedKn: round(wind.speedKn), trueWindAngleDeg: round(b.twaDeg, 1),
        },
        current: { setDeg: round(current.setDeg, 1), driftKn: round(current.driftKn) },
        nextMark,
        finished: b.finished,
        finishTimeS: b.finished && b.endTime !== null ? round(b.endTime) : null,
        wrecked: b.wrecked,
        collidedWith: b.collidedWith,
        otherBoats: race.boats.filter(o => o !== b).map(o => ({
          id: o.id, name: o.name,
          position: { x: round(o.x, 1), y: round(o.y, 1) },
          headingDeg: round(o.headingDeg, 1),
          speedKn: round(o.speedKn),
          bearingDeg: round((Math.atan2(o.x - b.x, -(o.y - b.y)) * 180 / Math.PI + 360) % 360, 1),
          distanceM: round(Math.hypot(o.x - b.x, o.y - b.y), 1),
          wrecked: o.wrecked !== null,
          closestApproach: closestApproach(b, o),
        })).sort((p, q) => p.distanceM - q.distanceM),
      };
    },

    isWater(x, y) {
      return !race.environment.isLand(x, y);
    },

    leaderboard() {
      const first = race.world.course.findIndex(f => f.kind === 'start') + 1;
      return standings(race).map((b, i) => ({
        position: i + 1, id: b.id, name: b.name,
        status: b.finished ? 'finished' as const : b.wrecked ? 'wrecked' as const : 'racing' as const,
        marks: race.world.course.slice(first).map((f, k) => {
          const t = b.markTimes[first + k];
          return { name: f.name, timeS: t === null || t === undefined ? null : round(t) };
        }),
      }));
    },

    course() {
      const xy = ([x, y]: [number, number]) => ({ x, y });
      return {
        features: race.world.course.map((f, i) => ({
          index: i, kind: f.kind, name: f.name, points: f.points.map(xy), rounding: race.passages[i].rounding,
        })),
        raceArea: race.world.racecourse?.map(xy) ?? null,
      };
    },

    start: () => startRace(race),
    pause: () => pauseRace(race),
    setRudder: (id, deg) => controls(id).setRudder(deg),
    setTrim: (id, trim) => controls(id).setTrim(trim),
    controls,
  };
}

/** Closest approach of two boats over the next 20 s, both on steady course and speed over the ground. */
function closestApproach(a: Boat, b: Boat): { distanceM: number; inS: number } {
  const vel = (o: Boat) => {
    if (o.wrecked || o.finished && o.sogKn < 0.1) return [0, 0];
    const r = o.cogDeg * Math.PI / 180, v = o.sogKn * KNOT;
    return [Math.sin(r) * v, -Math.cos(r) * v];
  };
  const [ax, ay] = vel(a), [bx, by] = vel(b);
  const dx = b.x - a.x, dy = b.y - a.y, vx = bx - ax, vy = by - ay;
  const v2 = vx * vx + vy * vy;
  const t = v2 < 1e-9 ? 0 : Math.max(0, Math.min(20, -(dx * vx + dy * vy) / v2));
  return { distanceM: round(Math.hypot(dx + vx * t, dy + vy * t), 1), inS: round(t, 1) };
}
