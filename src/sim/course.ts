// Course rules: what "passing" each course feature means.
//
// Every feature becomes a passage: a line segment the boat must sail across,
// in one direction.
// - Start, gate, finish: the line between its two ends, crossed coming from
//   the previous feature's side. Going round the end doesn't count.
// - Mark (one buoy): a line running outwards from the buoy, on the outside of
//   the turn the course makes there. To cross it you must sail round the
//   outside of the mark, leaving it on the inside of the turn: to port when
//   the course turns left, to starboard when it turns right. Cutting inside
//   the mark misses the line.

import type { World, Point, Polygon } from './world.ts';

/** How far the rounding line reaches out from a mark, metres. */
const ROUNDING_LINE_M = 1000;
/** Where to aim to round a mark: this far outside it, metres. */
export const ROUNDING_AIM_M = 40;

export type Side = 'port' | 'starboard';

export interface Passage {
  /** The line to cross. */
  a: Point;
  b: Point;
  /** Crossing only counts moving this way (dot product with movement > 0). */
  normal: Point;
  /** For marks: which side of the boat the mark must be left on. */
  rounding: Side | null;
  /** A sensible point to sail for to make the passage. */
  aim: Point;
}

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const scale = (a: Point, k: number): Point => [a[0] * k, a[1] * k];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const unit = (a: Point): Point => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
const perp = (a: Point): Point => [-a[1], a[0]];

export function centreOf(points: Point[]): Point {
  return [
    points.reduce((s, p) => s + p[0], 0) / points.length,
    points.reduce((s, p) => s + p[1], 0) / points.length,
  ];
}

/** The passage for every course feature, in sailing order. */
export function coursePassages(world: World): Passage[] {
  const centres = world.course.map(f => centreOf(f.points));
  return world.course.map((f, i) => {
    const here = centres[i];
    const prev = centres[i - 1], next = centres[i + 1];
    // Direction of travel into and out of this feature.
    const dIn = unit(prev ? sub(here, prev) : next ? sub(next, here) : [0, -1]);
    const dOut = unit(next ? sub(next, here) : dIn);

    if (f.points.length === 1) {
      // Rounding line points out of the turn: back along the way in, plus
      // away from the way out. Straight on? Use the left-hand side.
      let out = sub(dIn, dOut);
      if (Math.hypot(out[0], out[1]) < 1e-6) out = scale(perp(dIn), -1);
      out = unit(out);
      // Going round the outside means circling the mark the way the course turns.
      // (y is south, so a positive cross product is a right turn on screen.)
      const turn = cross(dIn, dOut) >= 0 ? 1 : -1;
      return {
        a: here,
        b: add(here, scale(out, ROUNDING_LINE_M)),
        normal: scale(perp(out), turn),
        rounding: turn > 0 ? 'starboard' : 'port',
        aim: add(here, scale(out, ROUNDING_AIM_M)),
      };
    }

    const [a, b] = f.points;
    let normal = perp(sub(b, a));
    if (dot(normal, dIn) < 0) normal = scale(normal, -1);
    return { a, b, normal, rounding: null, aim: here };
  });
}

/** Does the move p0 → p1 cross the passage, the right way? */
export function crossesPassage(p0: Point, p1: Point, pass: Passage): boolean {
  const move = sub(p1, p0);
  if (dot(move, pass.normal) <= 0) return false;
  return segmentsIntersect(p0, p1, pass.a, pass.b);
}

function segmentsIntersect(p: Point, p2: Point, q: Point, q2: Point): boolean {
  const r = sub(p2, p), s = sub(q2, q);
  const denom = cross(r, s);
  if (denom === 0) return false; // parallel
  const t = cross(sub(q, p), s) / denom;
  const u = cross(sub(q, p), r) / denom;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

/** Is a point inside a polygon? (even-odd rule) */
export function insidePolygon([x, y]: Point, poly: Polygon): boolean {
  // Ray cast to the east: count the edges crossed (even-odd rule). Only
  // edges that span y can count, so big polygons (shorelines) keep their
  // edges sorted into horizontal bands and test just one band.
  const edges = poly.length > BAND_MIN_POINTS ? bandEdges(poly, y) : null;
  let inside = false;
  if (edges) {
    for (let k = 0; k < edges.length; k += 2) {
      const [ax, ay] = poly[edges[k]], [bx, by] = poly[edges[k + 1]];
      if ((ay > y) !== (by > y) && x < ax + (y - ay) / (by - ay) * (bx - ax)) inside = !inside;
    }
    return inside;
  }
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[j];
    if ((ay > y) !== (by > y) && x < ax + (y - ay) / (by - ay) * (bx - ax)) inside = !inside;
  }
  return inside;
}

const BAND_MIN_POINTS = 32;
const BAND_M = 20;
const bandCache = new WeakMap<Polygon, { minY: number; bands: number[][] }>();

/** The edges (as index pairs i, j) that might span y, or [] if none can. */
function bandEdges(poly: Polygon, y: number): number[] {
  let cache = bandCache.get(poly);
  if (!cache) {
    const minY = Math.min(...poly.map(p => p[1])), maxY = Math.max(...poly.map(p => p[1]));
    const bands: number[][] = Array.from({ length: Math.floor((maxY - minY) / BAND_M) + 1 }, () => []);
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const lo = Math.min(poly[i][1], poly[j][1]), hi = Math.max(poly[i][1], poly[j][1]);
      for (let b = Math.floor((lo - minY) / BAND_M); b <= Math.floor((hi - minY) / BAND_M); b++) bands[b].push(i, j);
    }
    bandCache.set(poly, cache = { minY, bands });
  }
  return cache.bands[Math.floor((y - cache.minY) / BAND_M)] ?? [];
}
