// Wind and water current across the whole world, generated from a seed.
//
// Both come from 3D Perlin noise: two dimensions for position, one for time.
// So they vary from place to place AND change smoothly as the race goes on,
// and the same seed always gives the same conditions at the same moment.
// The seed and the strength of each effect live in config/sim.json.
//
// - Wind: the map's base wind (world.wind), with its direction and speed
//   wandering across the water and over time: shifts, lulls and puffs.
//   The pattern also drifts downwind, so puffs roll down the course.
// - Current: slow swirling eddies that shift and drift over time. They are
//   "curl noise", which makes the water flow round in loops rather than
//   piling up anywhere, and they fade out near the shore so the water
//   slides along the coast instead of into it.
//
// Every query takes `t`, the race time in seconds.

import type { World, Wind } from './world.ts';
import { createNoise3D, createRandom } from './random.ts';

/** Settings from config/sim.json. Anything left out gets a default. */
export interface EnvironmentConfig {
  /** Any number or string. Change it for a different wind and current pattern. */
  seed: number | string;
  wind?: {
    /** How far the wind direction swings either side of the base wind, degrees. */
    directionVariationDeg?: number;
    /** How far the wind speed swings either side of the base speed, as a fraction (0.3 = ±30%). */
    speedVariation?: number;
    /** Typical size of a patch of different wind, metres. */
    featureSizeM?: number;
    /** Roughly how long the wind pattern takes to change completely, seconds. */
    changePeriodS?: number;
    /** How fast puffs and lulls travel downwind, as a fraction of the wind speed. */
    driftFraction?: number;
  };
  current?: {
    /** Strongest current anywhere on the map, knots. */
    maxKn?: number;
    /** Typical size of an eddy, metres. */
    featureSizeM?: number;
    /** Current fades to nothing over this distance from the shore, metres. */
    shoreDampingM?: number;
    /** Roughly how long the eddies take to change completely, seconds. */
    changePeriodS?: number;
  };
}

/** A vector in knots: x east, y SOUTH (same axes as the world). */
export interface Vec {
  x: number;
  y: number;
}

/** Water current, as sailors give it: the direction it flows TOWARDS (the
 *  "set", degrees clockwise from north) and its speed (the "drift", knots). */
export interface Current {
  setDeg: number;
  driftKn: number;
}

/** Positions are metres; t is race time in seconds. */
export interface Environment {
  seed: number | string;
  /** The settings in use: config/sim.json with defaults filled in. */
  settings: {
    wind: Required<NonNullable<EnvironmentConfig['wind']>>;
    current: Required<NonNullable<EnvironmentConfig['current']>>;
  };
  /** Wind at a point: where it blows from and how fast. */
  windAt(x: number, y: number, t: number): Wind;
  /** Wind at a point as a vector in knots, pointing the way the air moves. */
  windVectorAt(x: number, y: number, t: number): Vec;
  /** Current at a point: where it flows to and how fast. */
  currentAt(x: number, y: number, t: number): Current;
  /** Current at a point as a vector in knots, pointing the way the water moves. */
  currentVectorAt(x: number, y: number, t: number): Vec;
  /** Distance to the nearest land, metres. 0 on land. Never changes. Approximate (50 m grid). */
  distanceToShore(x: number, y: number): number;
  /** Whether a point is on land, to within a few metres of the drawn shore. */
  isLand(x: number, y: number): boolean;
}

const DEFAULTS = {
  wind: { directionVariationDeg: 15, speedVariation: 0.3, featureSizeM: 1800, changePeriodS: 120, driftFraction: 0.5 },
  current: { maxKn: 1.5, featureSizeM: 2500, shoreDampingM: 400, changePeriodS: 600 },
};

const SHORE_CELL = 50; // metres: resolution of the distance-to-shore grid
const LAND_CELL = 5;   // metres: resolution of the land mask (running aground)
const KNOT = 1852 / 3600; // m/s

export function createEnvironment(world: World, config: EnvironmentConfig): Environment {
  if (config.seed === undefined || config.seed === null || config.seed === '') {
    throw new Error('Environment config needs a seed');
  }
  // config/sim.json, then the map's own overrides for its venue.
  const wind = { ...DEFAULTS.wind, ...config.wind, ...world.environment?.wind };
  const current = { ...DEFAULTS.current, ...config.current, ...world.environment?.current };
  for (const [name, v] of Object.entries({ ...wind, ...current })) {
    if (!(v >= 0)) throw new Error(`Environment config: ${name} must be zero or more`);
  }
  for (const [name, v] of Object.entries({
    'wind.featureSizeM': wind.featureSizeM, 'wind.changePeriodS': wind.changePeriodS,
    'current.featureSizeM': current.featureSizeM, 'current.changePeriodS': current.changePeriodS,
  })) {
    if (!(v > 0)) throw new Error(`Environment config: ${name} must be more than zero`);
  }

  // One generator, used in a fixed order, so each field gets its own noise.
  const random = createRandom(config.seed);
  const windDirNoise = createNoise3D(random);
  const windSpeedNoise = createNoise3D(random);
  const currentNoise = createNoise3D(random);

  // --- Wind ---
  // The whole pattern slides downwind with the base wind.
  const base = world.wind;
  const toward = (base.fromDeg + 180) * Math.PI / 180;
  const driftX = Math.sin(toward) * base.speedKn * KNOT * wind.driftFraction; // m/s
  const driftY = -Math.cos(toward) * base.speedKn * KNOT * wind.driftFraction;

  function windAt(x: number, y: number, t: number): Wind {
    const u = (x - driftX * t) / wind.featureSizeM;
    const v = (y - driftY * t) / wind.featureSizeM;
    const w = t / wind.changePeriodS;
    const fromDeg = base.fromDeg + wind.directionVariationDeg * windDirNoise(u, v, w);
    const speedKn = base.speedKn * (1 + wind.speedVariation * windSpeedNoise(u, v, w));
    return { fromDeg: ((fromDeg % 360) + 360) % 360, speedKn: Math.max(0, speedKn) };
  }

  // --- Current ---
  // The flow is the curl of a "stream function" psi: water runs along the
  // contours of psi. Scaling psi to zero at the shore makes the shore one
  // of those contours, so water runs along the coast and never onto land.
  const shoreDistance = createShoreDistance(world, current.shoreDampingM);
  const damping = current.shoreDampingM;
  const psi = (x: number, y: number, t: number) => {
    const d = shoreDistance(x, y);
    const shore = damping > 0 ? smoothstep(d / damping) : (d > 0 ? 1 : 0);
    if (shore === 0) return 0;
    return currentNoise(x / current.featureSizeM, y / current.featureSizeM, t / current.changePeriodS) * shore;
  };
  const H = 10; // metres: step for measuring how fast psi changes
  const rawCurrent = (x: number, y: number, t: number): Vec => ({
    x: (psi(x, y + H, t) - psi(x, y - H, t)) / (2 * H),
    y: -(psi(x + H, y, t) - psi(x - H, y, t)) / (2 * H),
  });

  // Scale so the strongest current on the map (sampled over a few moments
  // in time) is maxKn. Anything stronger later is capped.
  let strongest = 0;
  const N = 50;
  for (const t of [0, 0.37, 0.71, 1.13].map(k => k * current.changePeriodS)) {
    for (let i = 0; i <= N; i++) {
      for (let j = 0; j <= N; j++) {
        const c = rawCurrent(world.width * i / N, world.height * j / N, t);
        strongest = Math.max(strongest, Math.hypot(c.x, c.y));
      }
    }
  }
  const scale = strongest > 0 ? current.maxKn / strongest : 0;

  function currentVectorAt(x: number, y: number, t: number): Vec {
    const c = rawCurrent(x, y, t);
    let vx = c.x * scale, vy = c.y * scale;
    const speed = Math.hypot(vx, vy);
    if (speed > current.maxKn) { vx *= current.maxKn / speed; vy *= current.maxKn / speed; }
    return { x: vx, y: vy };
  }

  return {
    seed: config.seed,
    settings: { wind, current },
    windAt,
    windVectorAt(x, y, t) {
      const w = windAt(x, y, t);
      return fromBearing(w.fromDeg + 180, w.speedKn); // blows away from where it comes from
    },
    currentAt(x, y, t) {
      const c = currentVectorAt(x, y, t);
      return { setDeg: toBearing(c), driftKn: Math.hypot(c.x, c.y) };
    },
    currentVectorAt,
    distanceToShore: shoreDistance,
    isLand: createLandMask(world, shoreDistance),
  };
}

/** A vector (knots) pointing along a compass bearing. */
export function fromBearing(deg: number, length: number): Vec {
  const r = deg * Math.PI / 180;
  return { x: Math.sin(r) * length, y: -Math.cos(r) * length };
}

/** The compass bearing a vector points along, 0..360. */
export function toBearing(v: Vec): number {
  const deg = Math.atan2(v.x, -v.y) * 180 / Math.PI;
  return (deg + 360) % 360;
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Distance from any point to the nearest land, in metres (0 on land).
 * Worked out once on a grid covering the map plus a margin, then read back
 * with smooth (bilinear) interpolation. Past the grid, the edge value is used.
 */
function createShoreDistance(world: World, margin: number): (x: number, y: number) => number {
  const pad = margin + SHORE_CELL * 2;
  const x0 = -pad, y0 = -pad;
  const cols = Math.ceil((world.width + 2 * pad) / SHORE_CELL) + 1;
  const rows = Math.ceil((world.height + 2 * pad) / SHORE_CELL) + 1;
  const dist = new Float64Array(cols * rows).fill(Infinity);

  // Mark land cells: for each row, find where it crosses each polygon's
  // edges and fill between pairs of crossings (even-odd rule).
  for (let r = 0; r < rows; r++) {
    const y = y0 + r * SHORE_CELL;
    for (const poly of world.land) {
      const xs: number[] = [];
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [ax, ay] = poly[i], [bx, by] = poly[j];
        if ((ay > y) !== (by > y)) xs.push(ax + (y - ay) / (by - ay) * (bx - ax));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k] - x0) / SHORE_CELL));
        const c1 = Math.min(cols - 1, Math.floor((xs[k + 1] - x0) / SHORE_CELL));
        for (let c = c0; c <= c1; c++) dist[r * cols + c] = 0;
      }
    }
  }

  // Two-pass chamfer distance transform: a quick, close approximation of
  // straight-line distance to the nearest land cell.
  const D = SHORE_CELL, DD = SHORE_CELL * Math.SQRT2;
  const relax = (i: number, j: number, d: number) => { if (dist[j] + d < dist[i]) dist[i] = dist[j] + d; };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (c > 0) relax(i, i - 1, D);
      if (r > 0) {
        relax(i, i - cols, D);
        if (c > 0) relax(i, i - cols - 1, DD);
        if (c < cols - 1) relax(i, i - cols + 1, DD);
      }
    }
  }
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = cols - 1; c >= 0; c--) {
      const i = r * cols + c;
      if (c < cols - 1) relax(i, i + 1, D);
      if (r < rows - 1) {
        relax(i, i + cols, D);
        if (c < cols - 1) relax(i, i + cols + 1, DD);
        if (c > 0) relax(i, i + cols - 1, DD);
      }
    }
  }

  return (x, y) => {
    const gx = Math.max(0, Math.min(cols - 1.001, (x - x0) / SHORE_CELL));
    const gy = Math.max(0, Math.min(rows - 1.001, (y - y0) / SHORE_CELL));
    const c = Math.floor(gx), r = Math.floor(gy), fx = gx - c, fy = gy - r;
    const i = r * cols + c;
    const top = dist[i] + (dist[i + 1] - dist[i]) * fx;
    const bottom = dist[i + cols] + (dist[i + cols + 1] - dist[i + cols]) * fx;
    const d = top + (bottom - top) * fy;
    return Number.isFinite(d) ? d : Infinity;
  };
}

/**
 * Whether a point is on land, on a fine grid (LAND_CELL) over the map plus a
 * margin; past that, the coarse distance-to-shore grid decides. Cells are
 * filled row by row from where each row crosses the land polygons' edges.
 */
function createLandMask(world: World, coarse: (x: number, y: number) => number): (x: number, y: number) => boolean {
  const pad = 500;
  const x0 = -pad, y0 = -pad;
  const cols = Math.ceil((world.width + 2 * pad) / LAND_CELL);
  const rows = Math.ceil((world.height + 2 * pad) / LAND_CELL);
  const land = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const y = y0 + (r + 0.5) * LAND_CELL; // cell centres
    for (const poly of world.land) {
      const xs: number[] = [];
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [ax, ay] = poly[i], [bx, by] = poly[j];
        if ((ay > y) !== (by > y)) xs.push(ax + (y - ay) / (by - ay) * (bx - ax));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k] - x0) / LAND_CELL - 0.5));
        const c1 = Math.min(cols - 1, Math.floor((xs[k + 1] - x0) / LAND_CELL - 0.5));
        for (let c = c0; c <= c1; c++) land[r * cols + c] = 1;
      }
    }
  }
  return (x, y) => {
    const c = Math.floor((x - x0) / LAND_CELL), r = Math.floor((y - y0) / LAND_CELL);
    if (c < 0 || r < 0 || c >= cols || r >= rows) return coarse(x, y) <= 0;
    return land[r * cols + c] === 1;
  };
}
