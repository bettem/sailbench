// Builds maps/fremantle.json: Fremantle with the SailGP Perth course.
//
//   npm run build:map
//
// Sources:
//   - Coastline, harbours and river: OpenStreetMap (scripts/data/fremantle-osm.json,
//     © OpenStreetMap contributors, ODbL). Fetched from the Overpass API.
//   - Exclusion zone: traced in pixels from the Fremantle satellite image.
//   - Racecourse and course marks: traced in pixels from the SailGP ticketing
//     map, then fitted onto the satellite image.
//
// The satellite image was georeferenced against OSM: the South Mole tip is at
// pixel (988, 203), north is up, and one pixel is 1.58 m. (Its printed 200 m
// scale bar is wrong; both moles agree on 1.58 m/px.)

import { readFileSync, writeFileSync } from 'node:fs';
import polygonClipping, { type MultiPolygon, type Ring } from 'polygon-clipping';

import { projection, stitch, simplify, round, same, mapJson, type XY, type LatLon } from './lib/geo.ts';

const here = (p: string) => new URL(p, import.meta.url);

// --- World extent (lat/lon) and projection to metres -----------------------
// x grows east, y grows south, origin at the north-west corner.
const NORTH = -32.025, SOUTH = -32.090; // Port Beach .. South Beach
const WEST = 115.695, EAST = 115.790;   // offshore .. East Fremantle
const { KX, KY, project } = projection(NORTH, SOUTH, WEST);

// --- Satellite image pixels -> metres ---------------------------------------
const SAT_ANCHOR_PX: XY = [988, 203];
const SAT_ANCHOR: LatLon = [-32.0559036, 115.7321117]; // South Mole tip (OSM)
const SAT_M_PER_PX = 1.58;

function sat([px, py]: XY): XY {
  return project([
    SAT_ANCHOR[0] - (py - SAT_ANCHOR_PX[1]) * SAT_M_PER_PX / KY,
    SAT_ANCHOR[1] + (px - SAT_ANCHOR_PX[0]) * SAT_M_PER_PX / KX,
  ]);
}

// --- Ticketing map pixels -> satellite pixels (affine least-squares fit) ----
function fitAffine(pairs: [XY, XY][]): (p: XY) => XY {
  const rows = pairs.map(([[x, y]]) => [x, y, 1]);
  const AtA = [0, 1, 2].map(i => [0, 1, 2].map(j => rows.reduce((s, r) => s + r[i] * r[j], 0)));
  const coef = [0, 1].map(k =>
    solve3(AtA, [0, 1, 2].map(i => rows.reduce((s, r, n) => s + r[i] * pairs[n][1][k], 0))));
  return ([x, y]) => [0, 1].map(k => coef[k][0] * x + coef[k][1] * y + coef[k][2]) as XY;
}

function solve3(m: number[][], v: number[]): number[] {
  const a = m.map((row, i) => [...row, v[i]]);
  for (let c = 0; c < 3; c++) {
    let piv = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(a[r][c]) > Math.abs(a[piv][c])) piv = r;
    [a[c], a[piv]] = [a[piv], a[c]];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = a[r][c] / a[c][c];
      a[r] = a[r].map((x, i) => x - f * a[c][i]);
    }
  }
  return a.map((row, i) => row[3] / row[i]);
}

// Same features on both images: exclusion zone corners and the South Mole tip.
const ticketToSat = fitAffine([
  [[230, 232], [62, 270]], [[233, 650], [80, 1260]], [[765, 655], [1420, 1270]],
  [[757, 372], [1440, 750]], [[595, 183], [988, 203]],
]);
const ticket = (p: XY): XY => sat(ticketToSat(p));

// --- Land: OSM coastline minus harbours and river ---------------------------
interface OsmElement {
  type: 'way' | 'relation';
  tags: Record<string, string>;
  geometry?: LatLon[];
  members?: { role: string; geometry: LatLon[] }[];
}
const osm: { attribution: string; elements: OsmElement[] } =
  JSON.parse(readFileSync(here('data/fremantle-osm.json'), 'utf8'));

const landRings: Ring[] = [];
const coast = osm.elements.filter(e => e.tags.natural === 'coastline').map(e => e.geometry!);
for (let line of stitch(coast)) {
  if (!same(line[0], line[line.length - 1])) {
    // The open coastline runs north -> south with land on the east (left).
    // Close it far to the east, outside the map; clipping trims it later.
    line = [...line, [line[line.length - 1][0] - 0.01, EAST + 0.1], [line[0][0] + 0.01, EAST + 0.1]];
  }
  landRings.push(line.map(project));
}

const waterRings: Ring[] = [];
for (const e of osm.elements) {
  if (e.tags.natural !== 'water') continue;
  if (e.type === 'way') waterRings.push(e.geometry!.map(project));
  else {
    const outers = e.members!.filter(m => m.role === 'outer').map(m => m.geometry);
    for (const ring of stitch(outers)) if (same(ring[0], ring[ring.length - 1])) waterRings.push(ring.map(project));
  }
}

// Keep land a little past the map edges so the coast runs off-screen cleanly.
const W = (EAST - WEST) * KX, H = (SOUTH - NORTH) * -KY;
const MARGIN = 2000;
const clipBox: Ring = [[-MARGIN, -MARGIN], [W + MARGIN, -MARGIN], [W + MARGIN, H + MARGIN], [-MARGIN, H + MARGIN]];

const [firstLand, ...otherLand] = landRings.map(r => [r] as [Ring]);
const landShape: MultiPolygon = polygonClipping.intersection(
  polygonClipping.difference(
    polygonClipping.union(firstLand, ...otherLand),
    ...waterRings.map(r => [r] as [Ring]),
  ),
  [clipBox],
);

const land: XY[][] = [];
for (const [outerRing, ...holes] of landShape) {
  if (holes.length) console.warn(`warning: dropped ${holes.length} lake(s) inside land`);
  const ring = simplify(outerRing as XY[], 2).slice(0, -1).map(round); // drop closing point
  if (ring.length >= 3) land.push(ring);
}

// --- Course ----------------------------------------------------------------
const exclusionZone = ([[62, 270], [985, 195], [1000, 225], [1340, 262], [1500, 370],
  [1515, 430], [1440, 480], [1360, 560], [1335, 620], [1350, 690], [1440, 750],
  [1420, 1270], [80, 1260]] as XY[]).map(p => round(sat(p)));

const racecourse = ([[342, 368], [405, 310], [527, 310], [592, 196], [690, 192],
  [755, 270], [715, 348], [512, 563], [428, 498]] as XY[]).map(p => round(ticket(p)));

// In sailing order. Ticketing-map pixels.
const course = [
  { kind: 'start', name: 'Start', points: [[437, 404], [448, 440]] },
  { kind: 'mark', name: 'Mark 1', points: [[570, 446]] },
  { kind: 'gate', name: 'Leeward gate', points: [[661, 243], [675, 257]] },
  { kind: 'gate', name: 'Windward gate', points: [[455, 476], [466, 489]] },
  { kind: 'finish', name: 'Finish', points: [[634, 199], [650, 232]] },
].map(f => ({ ...f, points: (f.points as XY[]).map(p => round(ticket(p))) }));

const data = {
  name: 'Fremantle (SailGP Perth)',
  attribution: osm.attribution,
  width: Math.round(W),
  height: Math.round(H),
  land,
  exclusionZone,
  racecourse,
  course,
  // The "Fremantle Doctor": the afternoon sea breeze, from the south-west.
  wind: { fromDeg: 225, speedKn: 15 },
};

const out = here('../maps/fremantle.json');
writeFileSync(out, mapJson(data));
console.log(`wrote ${out.pathname}: ${land.length} land polygons, ` +
  `${land.reduce((n, p) => n + p.length, 0)} points`);
