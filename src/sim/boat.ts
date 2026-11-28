// A boat: where it is, which way it's pointing, how fast it's going, and
// how it's being sailed. Pure data; src/sim/physics.ts moves it.

import { createHelm, type Helm } from './helm.ts';

export interface Boat {
  id: string;
  name: string;
  /** Position in metres (x east, y south). */
  x: number;
  y: number;
  /** Which way the bow points, degrees clockwise from north. */
  headingDeg: number;
  /** Speed through the water, knots. */
  speedKn: number;
  /** Rudder and sail trim. Change through the control API, never directly. */
  helm: Helm;

  // Worked out by the physics each step (read-only for everyone else).
  /** True wind angle: where the wind comes from relative to the bow, -180..180.
   *  Positive = wind on the starboard side, negative = port. */
  twaDeg: number;
  /** Speed and direction over the ground (through the water plus current). */
  sogKn: number;
  cogDeg: number;

  // Race progress.
  /** Index into world.course of the next feature to reach. */
  nextFeature: number;
  /** Race time (s) each course feature was passed, by index into world.course; null = not yet. */
  markTimes: (number | null)[];
  finished: boolean;
  /** Race time (s) when the boat finished or was wrecked; null while still racing. */
  endTime: number | null;
  /** Why the boat is a wreck, or null if it's still sailing. A wreck never moves again. */
  wrecked: 'aground' | 'left race area' | 'collision' | null;
  /** For a collision: the id of the boat it hit. */
  collidedWith: string | null;
}

export function createBoat(id: string, name: string, x = 0, y = 0, headingDeg = 0): Boat {
  return {
    id, name, x, y, headingDeg,
    speedKn: 0,
    helm: createHelm(),
    twaDeg: 0, sogKn: 0, cogDeg: headingDeg,
    nextFeature: 0,
    markTimes: [],
    finished: false,
    endTime: null,
    wrecked: null,
    collidedWith: null,
  };
}
