// Pure game data. No DOM, no canvas: this module must also run in Node.
//
// Coordinates are metres. x grows to the east, y grows to the SOUTH
// (same as canvas), so north is -y.

export type Point = [x: number, y: number];
export type Polygon = Point[];

/** Axis-aligned rectangle in metres. */
export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * One part of the race course.
 * - start / finish: a line between two ends that boats must cross.
 * - gate: two buoys; boats pass between them and round either one.
 * - mark: a single buoy.
 */
export type CourseFeatureKind = 'start' | 'mark' | 'gate' | 'finish';

export interface CourseFeature {
  kind: CourseFeatureKind;
  name: string;
  points: Point[];
}

/**
 * Wind, as sailors give it: the direction it blows FROM, in degrees
 * clockwise from north (225 = from the south-west), and its speed in knots.
 */
export interface Wind {
  fromDeg: number;
  speedKn: number;
}

const POINTS_PER_KIND: Record<CourseFeatureKind, number> = { start: 2, mark: 1, gate: 2, finish: 2 };

/** Map data as stored in maps/*.json. Optional fields get defaults. */
export interface MapData {
  name?: string;
  width: number;
  height: number;
  /** Data credit for the map's sources, e.g. OpenStreetMap. */
  attribution?: string;
  /** Coastline and other land, as polygons. May extend past the map edges. */
  land?: number[][][];
  /** Area closed to spectator boats. */
  exclusionZone?: number[][];
  /** Area the race boats must stay inside. */
  racecourse?: number[][];
  /** Course features in sailing order. */
  course?: { kind: string; name?: string; points: number[][] }[];
  wind?: Wind;
  /**
   * Weather settings for this venue that override config/sim.json, e.g. a
   * lake has almost no current, and a narrow river needs the current to
   * fade much closer to the bank. Same keys as config/sim.json's.
   */
  environment?: MapEnvironment;
}

export interface MapEnvironment {
  wind?: Record<string, number>;
  current?: Record<string, number>;
}

export interface World {
  name: string;
  width: number;
  height: number;
  land: Polygon[];
  exclusionZone: Polygon | null;
  racecourse: Polygon | null;
  /** Course features in sailing order. */
  course: CourseFeature[];
  wind: Wind;
  /** This venue's overrides of config/sim.json's weather settings. */
  environment: MapEnvironment;
}

/** Validate and copy one polygon. */
function polygon(pts: number[][], what: string): Polygon {
  if (pts.length < 3) throw new Error(`${what} needs at least 3 points`);
  return pts.map(([x, y]): Point => [x, y]);
}

function courseFeature(f: { kind: string; name?: string; points: number[][] }, i: number): CourseFeature {
  if (!(f.kind in POINTS_PER_KIND)) throw new Error(`Course feature ${i} has unknown kind "${f.kind}"`);
  const kind = f.kind as CourseFeatureKind;
  if (f.points.length !== POINTS_PER_KIND[kind]) {
    throw new Error(`Course feature ${i} (${kind}) needs ${POINTS_PER_KIND[kind]} point(s)`);
  }
  return { kind, name: f.name ?? '', points: f.points.map(([x, y]): Point => [x, y]) };
}

function wind(w: Wind | undefined): Wind {
  if (!w) return { fromDeg: 0, speedKn: 0 };
  if (!(w.speedKn >= 0)) throw new Error('Wind speed must be zero or more');
  return { fromDeg: ((w.fromDeg % 360) + 360) % 360, speedKn: w.speedKn };
}

const COMPASS_POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** The nearest of the 16 compass points to a bearing, e.g. 230 → "SW". */
export function compassPoint(deg: number): string {
  const i = Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
  return COMPASS_POINTS[i];
}

/**
 * Build a world from plain map data (e.g. maps/default.json).
 * Validates the data and returns a fresh copy, so the caller's object
 * is never mutated by the game.
 */
export function createWorld(data: MapData): World {
  if (!(data.width > 0 && data.height > 0)) {
    throw new Error('Map needs a positive width and height');
  }

  return {
    name: data.name ?? 'Untitled',
    width: data.width,
    height: data.height,
    land: (data.land ?? []).map((pts, i) => polygon(pts, `Land ${i}`)),
    exclusionZone: data.exclusionZone ? polygon(data.exclusionZone, 'Exclusion zone') : null,
    racecourse: data.racecourse ? polygon(data.racecourse, 'Racecourse') : null,
    course: (data.course ?? []).map(courseFeature),
    wind: wind(data.wind),
    environment: { wind: { ...data.environment?.wind }, current: { ...data.environment?.current } },
  };
}

/** The smallest rectangle containing all the points. */
export function polygonBounds(pts: Polygon): Bounds {
  const xs = pts.map(p => p[0]);
  const ys = pts.map(p => p[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** The area the player should always be able to see: the racecourse if
 *  there is one, otherwise the whole map. */
export function courseBounds(world: World): Bounds {
  return world.racecourse
    ? polygonBounds(world.racecourse)
    : { minX: 0, minY: 0, maxX: world.width, maxY: world.height };
}
