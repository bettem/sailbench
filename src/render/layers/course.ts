// The race course: start line, marks, gates, finish line, and labels.
//
// Everything here is drawn in screen pixels (not metres), so buoys, lines
// and text stay the same crisp size at every zoom level.

import type { Layer } from '../renderer.ts';
import type { CourseFeature, Point } from '../../sim/world.ts';
import type { Camera } from '../camera.ts';
import { COLORS } from '../colors.ts';

type XY = { x: number; y: number };
type Rect = { x: number; y: number; w: number; h: number };

const BUOY_R = 6;          // buoy radius, px
const LINE_END_R = 5;      // start / finish end buoy radius, px
const END_CAP = 9;         // half-length of the start line's end caps, px
const LABEL_H = 20;        // label pill height, px
const LABEL_GAP = 10;      // space between a feature and its label, px

export const drawCourse: Layer = (ctx, { world }, camera) => {
  if (world.course.length === 0) return;

  const dpr = window.devicePixelRatio || 1;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // draw in CSS pixels
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const toScreen = ([x, y]: Point) => camera.worldToScreen(x, y);
  const features = world.course.map(f => ({ ...f, screen: f.points.map(toScreen) }));

  drawRoute(ctx, features.map(f => centre(f.screen)));

  for (const f of features) {
    if (f.kind === 'start') drawStartLine(ctx, f.screen[0], f.screen[1]);
    else if (f.kind === 'finish') drawFinishLine(ctx, f.screen[0], f.screen[1]);
    else if (f.kind === 'gate') drawGate(ctx, f.screen[0], f.screen[1]);
    else drawBuoy(ctx, f.screen[0], BUOY_R, COLORS.buoy);
  }

  drawLabels(ctx, features, courseCentre(world.racecourse, features, camera));
  ctx.restore();
};

// --- Pieces ---------------------------------------------------------------

/** Dotted line joining the features in sailing order. */
function drawRoute(ctx: CanvasRenderingContext2D, centres: XY[]): void {
  if (centres.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(centres[0].x, centres[0].y);
  for (const c of centres.slice(1)) ctx.lineTo(c.x, c.y);
  ctx.strokeStyle = COLORS.route;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([1, 6]);
  ctx.stroke();
  ctx.setLineDash([]);
}

/**
 * Start line: a bold green line between two end buoys, with short end caps
 * square to the line so it reads as a line to cross, not a pointer.
 */
function drawStartLine(ctx: CanvasRenderingContext2D, a: XY, b: XY): void {
  shadowedLine(ctx, a, b, 4, COLORS.startLine);

  // White dashes down the middle.
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'butt';
  ctx.setLineDash([6, 6]);
  ctx.stroke();
  ctx.setLineDash([]);

  // End caps: short bars perpendicular to the line.
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = -(b.y - a.y) / len * END_CAP, ny = (b.x - a.x) / len * END_CAP;
  for (const p of [a, b]) {
    ctx.beginPath();
    ctx.moveTo(p.x - nx, p.y - ny);
    ctx.lineTo(p.x + nx, p.y + ny);
    ctx.strokeStyle = COLORS.lineShadow;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.strokeStyle = COLORS.startLine;
    ctx.lineWidth = 3.5;
    ctx.stroke();
  }

  drawBuoy(ctx, a, LINE_END_R, COLORS.startLine);
  drawBuoy(ctx, b, LINE_END_R, COLORS.startLine);
}

/** Finish line: a black and white chequered bar between two buoys. */
function drawFinishLine(ctx: CanvasRenderingContext2D, a: XY, b: XY): void {
  shadowedLine(ctx, a, b, 5, COLORS.line);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 5;
  ctx.lineCap = 'butt';
  ctx.setLineDash([5, 5]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineCap = 'round';
  drawBuoy(ctx, a, LINE_END_R, COLORS.lineEnd);
  drawBuoy(ctx, b, LINE_END_R, COLORS.lineEnd);
}

/** Gate: two buoys joined by a faint line. */
function drawGate(ctx: CanvasRenderingContext2D, a: XY, b: XY): void {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.strokeStyle = COLORS.route;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
  drawBuoy(ctx, a, BUOY_R, COLORS.buoy);
  drawBuoy(ctx, b, BUOY_R, COLORS.buoy);
}

function shadowedLine(ctx: CanvasRenderingContext2D, a: XY, b: XY, width: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.strokeStyle = COLORS.lineShadow;
  ctx.lineWidth = width + 3;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

/** A round buoy with a drop shadow, white rim and a small highlight. */
function drawBuoy(ctx: CanvasRenderingContext2D, p: XY, r: number, color: string): void {
  circle(ctx, p.x + 1, p.y + 1.5, r + 1, COLORS.lineShadow);
  circle(ctx, p.x, p.y, r, color);
  ctx.strokeStyle = 'white';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  circle(ctx, p.x - r * 0.3, p.y - r * 0.3, r * 0.3, 'rgba(255, 255, 255, 0.55)');
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

// --- Labels ---------------------------------------------------------------

const KIND_COLOR: Record<CourseFeature['kind'], string> = {
  start: COLORS.startLine, finish: COLORS.lineEnd, gate: COLORS.buoy, mark: COLORS.buoy,
};

/**
 * Each label sits just outside its feature, on the side facing away from the
 * middle of the course, so labels spread outwards instead of piling up over
 * the racing area. If two labels would overlap, the later one moves further out.
 */
function drawLabels(
  ctx: CanvasRenderingContext2D,
  features: (CourseFeature & { screen: XY[] })[],
  middle: XY,
): void {
  ctx.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.letterSpacing = '0.08em';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left'; // text starts at the given x, after the dot
  const placed: Rect[] = [];

  for (const f of features) {
    if (!f.name) continue;
    const text = f.name.toUpperCase();
    const w = Math.ceil(ctx.measureText(text).width) + 26; // dot + padding
    const c = centre(f.screen);

    let dx = c.x - middle.x, dy = c.y - middle.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    // How far the feature itself reaches in that direction (lines and gates have length).
    const reach = Math.max(BUOY_R, ...f.screen.map(p => (p.x - c.x) * dx + (p.y - c.y) * dy + BUOY_R));
    // Distance from centre to the pill's edge in that direction.
    let dist = reach + LABEL_GAP + Math.abs(dx) * w / 2 + Math.abs(dy) * LABEL_H / 2;

    let rect: Rect;
    for (let tries = 0; ; tries++) {
      rect = { x: c.x + dx * dist - w / 2, y: c.y + dy * dist - LABEL_H / 2, w, h: LABEL_H };
      if (tries > 30 || !placed.some(r => overlaps(r, rect))) break;
      dist += 4;
    }
    placed.push(rect);

    // Pill
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, LABEL_H / 2);
    ctx.fillStyle = COLORS.labelBg;
    ctx.fill();
    ctx.strokeStyle = COLORS.labelBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
    // Colour dot matching the buoy, then the name.
    circle(ctx, rect.x + 10, rect.y + LABEL_H / 2, 3.5, KIND_COLOR[f.kind]);
    ctx.fillStyle = COLORS.label;
    ctx.fillText(text, rect.x + 18, rect.y + LABEL_H / 2 + 0.5);
  }
  ctx.letterSpacing = '0px';
}

function overlaps(a: Rect, b: Rect): boolean {
  const pad = 4;
  return a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
}

function centre(pts: XY[]): XY {
  return {
    x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
    y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
  };
}

/** The middle of the racecourse on screen, or of the course features without one. */
function courseCentre(racecourse: Point[] | null, features: { screen: XY[] }[], camera: Camera): XY {
  if (racecourse) return centre(racecourse.map(([x, y]) => camera.worldToScreen(x, y)));
  return centre(features.flatMap(f => f.screen));
}
