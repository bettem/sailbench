// The helm HUD: a round instrument fixed in the bottom-left corner.
//
//   - Middle: compass dial (north up, like the map) with the wind's direction
//     and speed at the player's boat, e.g. "SW 15 kn". A marker on the rim shows where the wind
//     comes from.
//   - Left edge: rudder slider. Top of the arc is hard to port (red),
//     bottom is hard to starboard (green), middle is straight.
//   - Right edge: trim slider. Bottom is eased right out, top is sheeted in.
//   - Top: boat speed gauge (display only), filling left to right, with the
//     reading in the gap at the top of the outer ring.
//
// Geometry uses compass bearings on screen: 0° = up, 90° = right, clockwise.
// The layout and hit-testing live here too, so drawing and dragging always agree.

import type { HudLayer } from '../renderer.ts';
import { compassPoint } from '../../sim/world.ts';
import { RUDDER_MAX_DEG } from '../../sim/helm.ts';
import { COLORS } from '../colors.ts';

const MARGIN = 20;     // gap to the screen edges, px
const PLATE_R = 102;   // background disc
const DIAL_R = 52;     // compass ring
const ARC_R = 74;      // slider track
const GRAB_PX = 14;    // how far from the track a press still grabs it

// Arcs, as bearings. Each spans 90°.
const RUDDER_MID = 270, RUDDER_SWING = 45; // 225 (starboard) .. 315 (port)
const TRIM_EASED = 135, TRIM_IN = 45;
// Speed gauge across the top, 324° round to 36° (written unwrapped as 396).
const SPEED_START = 324, SPEED_END = 396;
const SPEED_MAX_KN = 50; // SailGP F50s top out around 50 knots

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

type XY = { x: number; y: number };
export type HelmSlider = 'rudder' | 'trim';

// --- Layout & mapping (shared with input) -----------------------------------

export function helmCentre(screen: { height: number }): XY {
  return { x: MARGIN + PLATE_R, y: screen.height - MARGIN - PLATE_R };
}

const rudderToBearing = (deg: number) => RUDDER_MID - (deg / RUDDER_MAX_DEG) * RUDDER_SWING;
const bearingToRudder = (b: number) => ((RUDDER_MID - b) / RUDDER_SWING) * RUDDER_MAX_DEG;
const trimToBearing = (t: number) => TRIM_EASED - t * (TRIM_EASED - TRIM_IN);
const bearingToTrim = (b: number) => (TRIM_EASED - b) / (TRIM_EASED - TRIM_IN);

function bearingOf(c: XY, p: XY): number {
  const deg = Math.atan2(p.x - c.x, -(p.y - c.y)) * 180 / Math.PI;
  return (deg + 360) % 360;
}

function at(c: XY, bearing: number, r: number): XY {
  const a = bearing * Math.PI / 180;
  return { x: c.x + Math.sin(a) * r, y: c.y - Math.cos(a) * r };
}

/** What a press at screen point p lands on: a slider, the HUD itself, or nothing. */
export function helmHitTest(screen: { height: number }, p: XY): HelmSlider | 'hud' | null {
  const c = helmCentre(screen);
  const d = Math.hypot(p.x - c.x, p.y - c.y);
  if (d > PLATE_R) return null;
  if (Math.abs(d - ARC_R) <= GRAB_PX) {
    const b = bearingOf(c, p);
    if (b >= RUDDER_MID - RUDDER_SWING - 8 && b <= RUDDER_MID + RUDDER_SWING + 8) return 'rudder';
    if (b >= TRIM_IN - 8 && b <= TRIM_EASED + 8) return 'trim';
  }
  return 'hud';
}

/** The slider value under screen point p (unclamped; the control API clamps). */
export function helmSliderValue(screen: { height: number }, slider: HelmSlider, p: XY): number {
  const b = bearingOf(helmCentre(screen), p);
  if (slider === 'trim') return bearingToTrim(b);
  const deg = bearingToRudder(b);
  return Math.abs(deg) < 1.5 ? 0 : deg; // snap to centre
}

// --- Drawing ----------------------------------------------------------------
// Style: thin rings, a dense tick ring, segmented slider arcs that light up,
// all flat: no glows or shadows.

const SEGMENTS = 18;      // segments per slider arc
const SPEED_SEGMENTS = 15;
const SEG_GAP_DEG = 1.6;  // gap between segments
const SEG_W = 9;          // segment thickness, px

export const drawHelm: HudLayer = (ctx, { environment, race, player }, screen) => {
  if (!player) return;
  const wind = environment.windAt(player.x, player.y, race.time); // wind where the boat is, now
  const c = helmCentre(screen);

  // Plate
  ctx.beginPath();
  ctx.arc(c.x, c.y, PLATE_R, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.hudBg;
  ctx.fill();

  drawFrame(ctx, c);
  drawDial(ctx, c);
  drawWind(ctx, c, wind.fromDeg, wind.speedKn);
  drawRudder(ctx, c, player.helm.rudderDeg);
  drawTrim(ctx, c, player.helm.trim);
  drawSpeed(ctx, c, player.speedKn);
};

/** Outer broken ring with pointer notches, framing the whole instrument. */
function drawFrame(ctx: CanvasRenderingContext2D, c: XY): void {
  const r = PLATE_R - 5;
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.hudTick;
  // Broken at the top (speed reading) and bottom (rudder/trim readings).
  for (const [b1, b2] of [[18, 166], [194, 342]]) {
    ringArc(ctx, c, r, b1, b2);
    ctx.stroke();
  }
  // Short heavier brackets either side of the top gap.
  ctx.lineWidth = 3;
  ctx.strokeStyle = COLORS.hudMuted;
  for (const [b1, b2] of [[18, 28], [332, 342]]) {
    ringArc(ctx, c, r, b1, b2);
    ctx.stroke();
  }
}

function drawDial(ctx: CanvasRenderingContext2D, c: XY): void {
  // Ring
  ctx.beginPath();
  ctx.arc(c.x, c.y, DIAL_R, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
  ctx.fill();
  ctx.strokeStyle = COLORS.hudTick;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Dense ticks every 5°, longer every 45°, skipped where the letters sit.
  ctx.lineCap = 'butt';
  for (let deg = 0; deg < 360; deg += 5) {
    if (deg % 90 === 0) continue;
    const major = deg % 45 === 0;
    const a = at(c, deg, DIAL_R - (major ? 7 : 3));
    const b = at(c, deg, DIAL_R);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = major ? COLORS.hudMuted : COLORS.hudTick;
    ctx.lineWidth = major ? 1.5 : 1;
    ctx.stroke();
  }

  // Inner dashed ring and crosshair stubs.
  ctx.beginPath();
  ctx.arc(c.x, c.y, DIAL_R - 20, 0, Math.PI * 2);
  ctx.setLineDash([2, 3]);
  ctx.strokeStyle = COLORS.hudTick;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.font = `700 10px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [letter, bearing] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]] as const) {
    const p = at(c, bearing, DIAL_R - 9);
    ctx.fillStyle = letter === 'N' ? COLORS.compassNorth : COLORS.hudMuted;
    ctx.fillText(letter, p.x, p.y + 0.5);
  }
}

/** Wind: rim marker pointing in from where the wind comes, readout in the middle. */
function drawWind(ctx: CanvasRenderingContext2D, c: XY, fromDeg: number, speedKn: number): void {
  if (speedKn > 0) {
    triangle(ctx, at(c, fromDeg, DIAL_R - 13), at(c, fromDeg - 8, DIAL_R + 2), at(c, fromDeg + 8, DIAL_R + 2), COLORS.windArrow);
    // Faint line on towards the middle.
    const a = at(c, fromDeg, DIAL_R - 15);
    const b = at(c, fromDeg, DIAL_R - 22);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = COLORS.windArrow;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = COLORS.hudMuted;
  ctx.font = `600 7.5px ${FONT}`;
  ctx.letterSpacing = '0.14em';
  ctx.fillText('WIND', c.x + 1, c.y - 15);
  ctx.letterSpacing = '0px';

  ctx.fillStyle = COLORS.hudText;
  if (speedKn > 0) {
    ctx.font = `700 18px ${FONT}`;
    ctx.fillText(compassPoint(fromDeg), c.x, c.y + 1);
    ctx.font = `600 10px ${FONT}`;
    ctx.fillText(`${Math.round(speedKn)} kn`, c.x, c.y + 16);
  } else {
    ctx.font = `700 14px ${FONT}`;
    ctx.fillText('Calm', c.x, c.y + 3);
  }
}

function drawRudder(ctx: CanvasRenderingContext2D, c: XY, deg: number): void {
  const color = deg < 0 ? COLORS.port : COLORS.starboard;
  const thumb = rudderToBearing(deg);
  // Segments between the centre and the thumb light up.
  const lo = Math.min(thumb, RUDDER_MID), hi = Math.max(thumb, RUDDER_MID);
  drawSegments(ctx, c, RUDDER_MID - RUDDER_SWING, RUDDER_MID + RUDDER_SWING,
    mid => deg !== 0 && mid >= lo && mid <= hi, color);
  drawArcRails(ctx, c, RUDDER_MID - RUDDER_SWING, RUDDER_MID + RUDDER_SWING);
  drawCentreMark(ctx, c, RUDDER_MID);
  drawThumb(ctx, c, thumb, deg === 0 ? COLORS.hudText : color);

  const value = deg === 0 ? '0°' : `${Math.round(Math.abs(deg))}° ${deg < 0 ? 'P' : 'S'}`;
  drawReadout(ctx, c.x - 24, c.y-10, 'RUDDER', value, deg === 0 ? COLORS.hudText : color);
}

function drawTrim(ctx: CanvasRenderingContext2D, c: XY, trim: number): void {
  const thumb = trimToBearing(trim);
  // Segments from fully eased up to the thumb light up.
  drawSegments(ctx, c, TRIM_IN, TRIM_EASED, mid => trim > 0 && mid >= thumb, COLORS.windArrow);
  drawArcRails(ctx, c, TRIM_IN, TRIM_EASED);
  drawThumb(ctx, c, thumb, COLORS.windArrow);
  drawReadout(ctx, c.x + 24, c.y-10, 'TRIM', `${Math.round(trim * 100)}%`, COLORS.hudText);
}

/** Speed gauge: segments fill clockwise from the left as speed rises. */
function drawSpeed(ctx: CanvasRenderingContext2D, c: XY, speedKn: number): void {
  const fraction = Math.max(0, Math.min(1, speedKn / SPEED_MAX_KN));
  const filledTo = SPEED_START + fraction * (SPEED_END - SPEED_START);
  drawSegments(ctx, c, SPEED_START, SPEED_END, mid => mid <= filledTo, COLORS.hudText, SPEED_SEGMENTS);
  drawArcRails(ctx, c, SPEED_START, SPEED_END);

  // A tick every 10 knots, outside the track.
  ctx.strokeStyle = COLORS.hudTick;
  ctx.lineWidth = 1;
  for (let kn = 0; kn <= SPEED_MAX_KN; kn += 10) {
    const b = SPEED_START + (kn / SPEED_MAX_KN) * (SPEED_END - SPEED_START);
    const a = at(c, b, ARC_R + SEG_W / 2 + 4);
    const z = at(c, b, ARC_R + SEG_W / 2 + 8);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(z.x, z.y);
    ctx.stroke();
  }

  // Reading, in the gap at the top of the outer ring: "12.4 KN".
  const y = c.y+2 - (PLATE_R - 7);
  const value = speedKn.toFixed(1);
  ctx.textBaseline = 'middle';
  ctx.font = `700 12px ${FONT}`;
  const valueW = ctx.measureText(value).width;
  ctx.font = `600 7.5px ${FONT}`;
  ctx.letterSpacing = '0.12em';
  const unitW = ctx.measureText('KN').width;
  const left = c.x - (valueW + 3 + unitW) / 2;
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.hudMuted;
  ctx.fillText('KN', left + valueW + 3, y + 1);
  ctx.letterSpacing = '0px';
  ctx.font = `700 12px ${FONT}`;
  ctx.fillStyle = COLORS.hudText;
  ctx.fillText(value, left, y);
}

/** A track as separate segments; `lit` decides which are filled. */
function drawSegments(ctx: CanvasRenderingContext2D, c: XY, b1: number, b2: number,
                      lit: (midBearing: number) => boolean, color: string, count = SEGMENTS): void {
  const step = (b2 - b1) / count;
  ctx.lineCap = 'butt';
  ctx.lineWidth = SEG_W;
  for (let i = 0; i < count; i++) {
    const s1 = b1 + i * step + SEG_GAP_DEG / 2;
    const s2 = b1 + (i + 1) * step - SEG_GAP_DEG / 2;
    const on = lit((s1 + s2) / 2);
    ringArc(ctx, c, ARC_R, s1, s2);
    ctx.strokeStyle = on ? color : 'rgba(255, 255, 255, 0.08)';
    ctx.stroke();
  }
}

/** Thin guide lines just inside and outside a slider track. */
function drawArcRails(ctx: CanvasRenderingContext2D, c: XY, b1: number, b2: number): void {
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.hudTick;
  for (const r of [ARC_R - SEG_W / 2 - 4, ARC_R + SEG_W / 2 + 4]) {
    ringArc(ctx, c, r, b1, b2);
    ctx.stroke();
  }
  // End caps
  for (const b of [b1, b2]) {
    const a = at(c, b, ARC_R - SEG_W / 2 - 4);
    const z = at(c, b, ARC_R + SEG_W / 2 + 4);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(z.x, z.y);
    ctx.stroke();
  }
}

/** Small notch outside the track marking the centre (rudder straight). */
function drawCentreMark(ctx: CanvasRenderingContext2D, c: XY, bearing: number): void {
  const r = ARC_R + SEG_W / 2 + 4;
  triangle(ctx, at(c, bearing, r + 1), at(c, bearing - 3, r + 7), at(c, bearing + 3, r + 7), COLORS.hudMuted);
}

/** Thumb: a bright bar across the track with a chevron outside pointing in. */
function drawThumb(ctx: CanvasRenderingContext2D, c: XY, bearing: number, color: string): void {
  const inner = at(c, bearing, ARC_R - SEG_W / 2 - 6);
  const outer = at(c, bearing, ARC_R + SEG_W / 2 + 6);
  ctx.beginPath();
  ctx.moveTo(inner.x, inner.y);
  ctx.lineTo(outer.x, outer.y);
  ctx.strokeStyle = COLORS.hudText;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.stroke();
  const r = ARC_R + SEG_W / 2 + 7;
  triangle(ctx, at(c, bearing, r), at(c, bearing - 4.5, r + 9), at(c, bearing + 4.5, r + 9), color);
}

/** Caption and value, stacked, in the gap at the bottom of the plate. */
function drawReadout(ctx: CanvasRenderingContext2D, x: number, cy: number, caption: string, value: string, color: string): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = COLORS.hudMuted;
  ctx.font = `600 7.5px ${FONT}`;
  ctx.letterSpacing = '0.12em';
  ctx.fillText(caption, x + 1, cy + 69);
  ctx.letterSpacing = '0px';
  ctx.fillStyle = color;
  ctx.font = `700 12px ${FONT}`;
  ctx.fillText(value, x, cy + 82);
}

// --- Small helpers ------------------------------------------------------------

/** Path for an arc from bearing b1 clockwise to b2 at radius r. */
function ringArc(ctx: CanvasRenderingContext2D, c: XY, r: number, b1: number, b2: number): void {
  const rad = (b: number) => (b - 90) * Math.PI / 180;
  ctx.beginPath();
  ctx.arc(c.x, c.y, r, rad(b1), rad(b2));
}

function triangle(ctx: CanvasRenderingContext2D, a: XY, b: XY, d: XY, fill: string): void {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(d.x, d.y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}
