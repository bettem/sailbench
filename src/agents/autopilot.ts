// A simple computer helmsman. It plays only through the game API
// (observe / course, then setRudder / setTrim), exactly as an LLM player will.
//
// Strategy:
// - Sail for the next mark's aim point (the API puts it on the correct side
//   of each mark, so following it rounds marks properly and goes through gates).
// - If that's too close to the wind, beat: close-hauled on one tack, tacking
//   once the mark is well over on the other side.
// - Look ahead along the chosen heading. If it leaves the race area, runs
//   onto land (e.g. an island inside the area), or comes too close to
//   where another boat (or wreck) will be, pick the
//   nearest sailable heading that's clear (this is also how it tacks off
//   the boundary and keeps out of other boats' way).
// - Trim for the current wind angle.

import type { GameApi } from '../api/game.ts';
import type { Point } from '../sim/world.ts';
import { angleDiff, optimalTrim, KNOT } from '../sim/physics.ts';
import { insidePolygon } from '../sim/course.ts';
import { RUDDER_MAX_DEG } from '../sim/helm.ts';

export interface AutopilotOptions {
  /** How close to the wind it sails upwind, degrees. */
  upwindDeg?: number;
  /** How far past dead upwind the mark must be before it tacks, degrees. */
  tackMarginDeg?: number;
  /** Rudder degrees per degree of heading error. */
  gain?: number;
  /** How far ahead it checks for the race boundary, in seconds of sailing (plus a margin). */
  lookaheadS?: number;
}

const LOOKAHEAD_MARGIN_M = 10;
const LOOKAHEAD_STEP_S = 0.1;
/** Land is looked for this much further ahead than the race-area edge,
 *  metres: running aground ends the race, and the boat turns in an arc, not
 *  on the spot, so it needs room to get round an island or a river bend. */
const LAND_MARGIN_M = 40;
/** ...and needs this much room either side of its track, metres. */
const LAND_SIDE_M = 15;
const LEAVES_AREA = -1;
const HITS_LAND = -2;
/** Keep at least this far from other boats, metres. */
const CLEARANCE_M = 2;
/** Only worry about boats this close, metres. */
const WATCH_M = 250;

export function createAutopilot(api: GameApi, boatId: string, opts: AutopilotOptions = {}): () => void {
  const { upwindDeg = 45, tackMarginDeg = 15, gain = 1.5, lookaheadS = 4 } = opts;
  const area: Point[] | null = api.course().raceArea?.map(p => [p.x, p.y] as Point) ?? null;

  return function update() {
    const o = api.observe(boatId);
    if (o.wrecked) return;
    const windFrom = o.wind.fromDeg;
    const sailable = (h: number) => Math.abs(angleDiff(windFrom, h)) >= upwindDeg;

    // Head for the next mark; once finished, turn head to wind and coast to a stop.
    let target = o.nextMark ? o.nextMark.bearingDeg : windFrom;
    const markTwa = angleDiff(windFrom, target);
    let otherTack: number | null = null; // when beating, the heading on the other tack
    if (o.nextMark && Math.abs(markTwa) < upwindDeg) {
      // Too close to the wind: beat. Stay on this tack unless the mark is
      // well over on the other side.
      const tack = Math.sign(o.wind.trueWindAngleDeg) || 1;
      const side = Math.sign(markTwa) !== tack && Math.abs(markTwa) > tackMarginDeg ? -tack : tack;
      target = windFrom - side * upwindDeg;
      otherTack = windFrom + side * upwindDeg;
    }

    // Stay inside the race area (while racing) and clear of other boats.
    // Assume everyone else holds their course and speed for a few seconds.
    const others = o.otherBoats.filter(b => b.distanceM < WATCH_M).map(b => {
      const r = b.headingDeg * Math.PI / 180, v = b.wrecked ? 0 : b.speedKn * KNOT;
      return { x: b.position.x, y: b.position.y, vx: Math.sin(r) * v, vy: -Math.cos(r) * v };
    });
    const checkArea = area !== null && o.nextMark !== null;
    if (checkArea || others.length) {
      const speed = Math.max(o.speedKn, 8) * KNOT; // m/s; assume some way on, even from rest
      const horizon = lookaheadS + LOOKAHEAD_MARGIN_M / speed;
      const landHorizon = horizon + LAND_MARGIN_M / speed;
      // Closest this heading gets to another boat over the next few seconds
      // (LEAVES_AREA or HITS_LAND if it does).
      const clearance = (h: number) => {
        const r = h * Math.PI / 180, ux = Math.sin(r) * speed, uy = -Math.cos(r) * speed;
        let closest = Infinity;
        for (let t = LOOKAHEAD_STEP_S; t <= landHorizon; t += LOOKAHEAD_STEP_S) {
          const x = o.position.x + ux * t, y = o.position.y + uy * t;
          if (checkArea && !(api.isWater(x, y)
            && api.isWater(x - uy / speed * LAND_SIDE_M, y + ux / speed * LAND_SIDE_M)
            && api.isWater(x + uy / speed * LAND_SIDE_M, y - ux / speed * LAND_SIDE_M))) return HITS_LAND;
          if (t > horizon) continue; // beyond here, only land matters
          if (checkArea && !insidePolygon([x, y], area!)) return LEAVES_AREA;
          for (const b of others) closest = Math.min(closest, Math.hypot(x - (b.x + b.vx * t), y - (b.y + b.vy * t)));
        }
        return closest;
      };
      // Beating towards land: tack off it, if the other tack is clear.
      if (otherTack !== null && clearance(target) === HITS_LAND && clearance(otherTack) >= CLEARANCE_M) target = otherTack;
      if (clearance(target) < CLEARANCE_M) {
        // The nearest sailable heading that's clear, trying starboard first
        // (as the rules say for boats meeting head on). If none is fully
        // clear, the one that keeps furthest away.
        let best = target, bestClear = clearance(target);
        for (let off = 10; off <= 180 && bestClear < CLEARANCE_M; off += 10) {
          for (const h of [target + off, target - off]) {
            if (!sailable(h)) continue;
            const c = clearance(h);
            if (c > bestClear) { best = h; bestClear = c; }
            if (c >= CLEARANCE_M) break;
          }
        }
        target = best;
      }
    }

    const error = angleDiff(target, o.headingDeg);
    api.setRudder(boatId, Math.max(-RUDDER_MAX_DEG, Math.min(RUDDER_MAX_DEG, error * gain)));
    api.setTrim(boatId, optimalTrim(o.wind.trueWindAngleDeg));
  };
}
