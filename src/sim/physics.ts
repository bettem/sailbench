// How a boat moves: a simplified F50 foiling catamaran.
//
// - The wind angle sets the best possible speed (the "polar"): nothing head
//   to wind, fastest on a beam reach, a little slower dead downwind.
// - Trim scales that: each wind angle has a best trim, and being off it costs
//   speed. Sheeted in for upwind, eased out for downwind.
// - The boat speeds up and slows down gradually towards that target.
// - The rudder turns the boat, faster at speed, and drags a little.
// - The current carries the boat along on top of its own speed.
// - Hitting land wrecks it.

import type { Boat } from './boat.ts';
import type { Environment } from './environment.ts';
import { RUDDER_MAX_DEG } from './helm.ts';

export const KNOT = 1852 / 3600; // metres per second

/** Boat speed as a multiple of wind speed, by true wind angle (degrees off the bow). */
const POLAR: [twa: number, ratio: number][] = [
  [0, 0], [30, 0], [40, 0.9], [50, 1.5], [70, 1.9], [90, 2.1],
  [110, 2.2], [130, 2.0], [150, 1.7], [180, 1.3],
];
/** Below this wind angle the boat can't sail: it's "in irons". */
export const NO_GO_DEG = 35;

const MAX_TURN_DEG_PER_S = 30;   // at full rudder and full speed
const FULL_TURN_SPEED_KN = 10;   // turning gets sluggish below this
const ACCEL_S = 4;               // time constant for speeding up
const DECEL_S = 2.5;             // ...and for slowing down
const RUDDER_DRAG = 0.25;        // fraction of speed lost at full rudder

/** Best speed for this wind angle and speed, with perfect trim. */
export function polarSpeedKn(twaDeg: number, windKn: number): number {
  const a = Math.min(180, Math.abs(twaDeg));
  for (let i = 1; i < POLAR.length; i++) {
    const [a1, r1] = POLAR[i];
    if (a <= a1) {
      const [a0, r0] = POLAR[i - 1];
      return windKn * (r0 + (r1 - r0) * (a - a0) / (a1 - a0));
    }
  }
  return windKn * POLAR[POLAR.length - 1][1];
}

/** The ideal trim for a wind angle: 1 (sheeted in) close-hauled, 0 (eased) dead downwind. */
export function optimalTrim(twaDeg: number): number {
  return Math.max(0, Math.min(1, 1 - (Math.abs(twaDeg) - 40) / 120));
}

/** Fraction of polar speed reached with this trim (1 = perfect). */
export function trimEfficiency(trim: number, twaDeg: number): number {
  const off = trim - optimalTrim(twaDeg);
  return Math.max(0.1, 1 - 2.5 * off * off);
}

/** Signed angle a - b, wrapped to -180..180. */
export function angleDiff(a: number, b: number): number {
  return ((((a - b) % 360) + 540) % 360) - 180;
}

/** Advance one boat by dt seconds. t is the race time (wind and current change over time). */
export function stepBoat(boat: Boat, env: Environment, dt: number, t = 0): void {
  if (boat.wrecked) return;
  const wind = env.windAt(boat.x, boat.y, t);
  boat.twaDeg = angleDiff(wind.fromDeg, boat.headingDeg);

  // Speed: ease towards the target.
  const rudder = boat.helm.rudderDeg / RUDDER_MAX_DEG;
  const target = polarSpeedKn(boat.twaDeg, wind.speedKn)
    * trimEfficiency(boat.helm.trim, boat.twaDeg)
    * (1 - RUDDER_DRAG * rudder * rudder);
  const tau = target > boat.speedKn ? ACCEL_S : DECEL_S;
  boat.speedKn += (target - boat.speedKn) * (1 - Math.exp(-dt / tau));

  // Turning: needs water flowing past the rudder, but a little works at rest.
  const grip = Math.max(0.1, Math.min(1, boat.speedKn / FULL_TURN_SPEED_KN));
  boat.headingDeg = (((boat.headingDeg + rudder * MAX_TURN_DEG_PER_S * grip * dt) % 360) + 360) % 360;

  // Move: own speed along the heading, plus the current.
  const h = boat.headingDeg * Math.PI / 180;
  const cur = env.currentVectorAt(boat.x, boat.y, t);
  const vx = (Math.sin(h) * boat.speedKn + cur.x) * KNOT;
  const vy = (-Math.cos(h) * boat.speedKn + cur.y) * KNOT;
  const nx = boat.x + vx * dt, ny = boat.y + vy * dt;
  if (!env.isLand(nx, ny)) {
    boat.x = nx;
    boat.y = ny;
    boat.sogKn = Math.hypot(vx, vy) / KNOT;
    if (boat.sogKn > 0.01) boat.cogDeg = (Math.atan2(vx, -vy) * 180 / Math.PI + 360) % 360;
  } else {
    boat.wrecked = 'aground'; // stays just off the shore, where it hit
    boat.speedKn = 0;
    boat.sogKn = 0;
  }
}
