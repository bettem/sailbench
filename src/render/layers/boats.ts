// The fleet: each boat drawn as a small catamaran with its wing sail, a
// fading wake behind it, and its name. The player's boat is white; the
// others get a colour each. Ghosts (saved runs) are drawn faint, underneath.
//
// Drawn in screen pixels with a minimum size, so boats stay visible when
// zoomed out (a real F50 is 15 m long: a few pixels on the course view).

import type { Layer } from '../renderer.ts';
import type { Boat } from '../../sim/boat.ts';
import { COLORS } from '../colors.ts';

const BOAT_M = 15;        // real length, metres
const MIN_PX = 18;        // never drawn shorter than this
const WAKE_POINTS = 60;   // how many positions each wake remembers
const WAKE_STEP_M = 12;

const GHOST_ALPHA = 0.45;
const EXPLOSION_S = 1.8;  // how long the explosion lasts (race time, so pausing freezes it)

// Wakes are display-only, so they live here rather than in the sim.
const wakes = new Map<string, { x: number; y: number }[]>();
let lastTime = 0;

export const drawBoats: Layer = (ctx, { race, player, ghosts }, camera) => {
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // CSS pixels
  const len = Math.max(MIN_PX, BOAT_M * camera.zoom);
  if (race.time < lastTime) wakes.clear(); // the race was restarted
  lastTime = race.time;

  // Ghosts first and faint, each in the next colour after the fleet's.
  const ghostColor = (i: number) => COLORS.boats[(race.boats.length + i) % COLORS.boats.length];
  ctx.globalAlpha = GHOST_ALPHA;
  ghosts.forEach((g, i) => {
    drawWake(ctx, g, ghostColor(i), camera.worldToScreen.bind(camera));
    const p = camera.worldToScreen(g.x, g.y);
    if (g.wrecked) drawWreck(ctx, g, p, len, ghostColor(i));
    else drawHull(ctx, g, p, len, ghostColor(i));
  });
  ctx.globalAlpha = 1;

  // Others first, player on top.
  const boats = [...race.boats.filter(b => b !== player), ...race.boats.filter(b => b === player)];
  for (const boat of boats) {
    const color = boat === player ? COLORS.playerBoat : COLORS.boats[race.boats.indexOf(boat) % COLORS.boats.length];
    drawWake(ctx, boat, color, camera.worldToScreen.bind(camera));
  }
  for (const boat of boats) {
    const color = boat === player ? COLORS.playerBoat : COLORS.boats[race.boats.indexOf(boat) % COLORS.boats.length];
    const p = camera.worldToScreen(boat.x, boat.y);
    if (boat.wrecked) drawWreck(ctx, boat, p, len, color);
    else drawHull(ctx, boat, p, len, color);
  }
  // Explosions over boats that have just collided.
  for (const boat of boats) {
    if (boat.wrecked !== 'collision' || boat.endTime === null) continue;
    const age = race.time - boat.endTime;
    if (age >= 0 && age < EXPLOSION_S) drawExplosion(ctx, camera.worldToScreen(boat.x, boat.y), len, age, boat.id);
  }
  // Names last, player's first: a label that would overlap one already
  // drawn is skipped, so bunched-up boats (e.g. at the start) stay readable.
  const placed: Rect[] = [];
  for (const boat of [...boats].reverse()) {
    const color = boat === player ? COLORS.playerBoat : COLORS.boats[race.boats.indexOf(boat) % COLORS.boats.length];
    drawName(ctx, boat, camera.worldToScreen(boat.x, boat.y), len, color, boat === player, placed);
  }
  ghosts.forEach((g, i) => drawName(ctx, g, camera.worldToScreen(g.x, g.y), len, ghostColor(i), false, placed, true));
};

type Rect = { x: number; y: number; w: number; h: number };
const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function drawWake(
  ctx: CanvasRenderingContext2D, boat: Boat, color: string,
  toScreen: (x: number, y: number) => { x: number; y: number },
): void {
  let wake = wakes.get(boat.id);
  if (!wake) wakes.set(boat.id, wake = []);
  const last = wake[wake.length - 1];
  if (!last || Math.hypot(boat.x - last.x, boat.y - last.y) >= WAKE_STEP_M) {
    wake.push({ x: boat.x, y: boat.y });
    if (wake.length > WAKE_POINTS) wake.shift();
  }
  // Fade out towards the tail: draw each segment a little fainter.
  ctx.lineCap = 'round';
  ctx.lineWidth = 2;
  ctx.strokeStyle = color;
  const pts = [...wake.map(w => toScreen(w.x, w.y)), toScreen(boat.x, boat.y)];
  const base = ctx.globalAlpha;
  for (let i = 1; i < pts.length; i++) {
    ctx.globalAlpha = base * 0.5 * (i / pts.length) ** 1.5;
    ctx.beginPath();
    ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
    ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
  ctx.globalAlpha = base;
}

/** Twin-hulled catamaran, bow up before rotating, with the wing sail swung
 *  out to leeward by however far it's eased. */
function drawHull(ctx: CanvasRenderingContext2D, boat: Boat, p: { x: number; y: number }, len: number, color: string): void {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(boat.headingDeg * Math.PI / 180);

  const half = len / 2, beam = len * 0.6, hullW = len * 0.13;
  const hull = (cx: number) => {
    ctx.beginPath();
    ctx.moveTo(cx, -half);                                          // bow
    ctx.quadraticCurveTo(cx + hullW, -half * 0.3, cx + hullW / 2, half); // starboard side to stern
    ctx.lineTo(cx - hullW / 2, half);
    ctx.quadraticCurveTo(cx - hullW, -half * 0.3, cx, -half);       // back to bow
  };

  // Shadow, trampoline, then hulls.
  ctx.fillStyle = COLORS.lineShadow;
  for (const s of [-1, 1]) { ctx.save(); ctx.translate(1, 1.5); hull(s * beam / 2); ctx.fill(); ctx.restore(); }
  ctx.fillStyle = 'rgba(10, 20, 30, 0.55)';
  ctx.fillRect(-beam / 2, -half * 0.15, beam, half * 0.75);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-beam / 2, -half * 0.15); ctx.lineTo(beam / 2, -half * 0.15); // front beam
  ctx.moveTo(-beam / 2, half * 0.6); ctx.lineTo(beam / 2, half * 0.6);     // rear beam
  ctx.stroke();
  for (const s of [-1, 1]) {
    hull(s * beam / 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Wing sail: from the mast, swung aft to leeward. Eased = further out.
  const sailOut = (10 + (1 - boat.helm.trim) * 75) * Math.PI / 180;
  const leeward = boat.twaDeg >= 0 ? -1 : 1; // wind from starboard → sail to port
  const mastY = -half * 0.1, wing = len * 0.55;
  ctx.beginPath();
  ctx.moveTo(0, mastY);
  ctx.lineTo(Math.sin(sailOut) * wing * leeward, mastY + Math.cos(sailOut) * wing);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.strokeStyle = COLORS.sail;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

/**
 * A shipwreck: the hulls snapped and lying askew, the wing sail down across
 * them, debris scattered around, all faded and half sunk.
 */
function drawWreck(ctx: CanvasRenderingContext2D, boat: Boat, p: { x: number; y: number }, len: number, color: string): void {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate((boat.headingDeg + 25) * Math.PI / 180); // slewed round as it hit

  const half = len / 2, beam = len * 0.6, hullW = len * 0.13;
  // Dark patch of churned water / oil under the wreck.
  ctx.beginPath();
  ctx.ellipse(0, 0, len * 0.75, len * 0.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.wreckWater;
  ctx.fill();

  // Each hull in two broken pieces, the back halves knocked off line.
  const piece = (cx: number, y0: number, y1: number, angle: number) => {
    ctx.save();
    ctx.translate(cx, (y0 + y1) / 2);
    ctx.rotate(angle);
    const h = (y1 - y0) / 2;
    ctx.beginPath();
    ctx.moveTo(-hullW / 2, -h);
    ctx.lineTo(hullW / 2, -h + hullW * 0.3);   // jagged break at the top
    ctx.lineTo(hullW / 2, h);
    ctx.lineTo(-hullW / 2, h - hullW * 0.4);   // ...and the bottom
    ctx.closePath();
    ctx.fillStyle = COLORS.wreckHull;
    ctx.fill();
    ctx.strokeStyle = color;
    const base = ctx.globalAlpha;
    ctx.globalAlpha = base * 0.6;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.globalAlpha = base;
    ctx.restore();
  };
  piece(-beam / 2, -half, -half * 0.05, -0.1);
  piece(-beam / 2 - hullW * 0.6, half * 0.1, half, 0.35);
  piece(beam / 2, -half * 0.9, half * 0.2, 0.15);
  piece(beam / 2 + hullW, half * 0.35, half * 1.05, -0.5);

  // Wing sail collapsed across the hulls.
  ctx.beginPath();
  ctx.moveTo(-beam * 0.75, -half * 0.45);
  ctx.lineTo(beam * 0.8, half * 0.35);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.strokeStyle = COLORS.sail;
  ctx.lineWidth = 3;
  ctx.stroke();

  // Debris.
  ctx.fillStyle = COLORS.wreckHull;
  for (const [x, y, w] of [[0.55, -0.55, 0.1], [-0.65, 0.5, 0.08], [0.15, 0.7, 0.07], [-0.2, -0.75, 0.06]]) {
    ctx.fillRect(x * len - (w * len) / 2, y * len - 1, w * len, 2);
  }
  ctx.restore();
}

/**
 * A collision explosion, `age` seconds in: a white-hot flash swelling into a
 * fireball, a shock ring racing outwards, sparks flying, then smoke.
 * Sizes scale with the boat as drawn.
 */
function drawExplosion(ctx: CanvasRenderingContext2D, p: { x: number; y: number }, len: number, age: number, id: string): void {
  const t = age / EXPLOSION_S;               // 0 → 1 over the whole effect
  const easeOut = (x: number) => 1 - (1 - Math.min(1, x)) ** 3;
  ctx.save();

  // Smoke: grey puffs that rise a little and fade.
  for (let i = 0; i < 5; i++) {
    const a = rand(id, i) * Math.PI * 2, d = len * (0.3 + 0.9 * easeOut(t * 1.5)) * rand(id, i + 10);
    const r = len * (0.4 + 1.1 * easeOut(t * 1.2)) * (0.6 + 0.4 * rand(id, i + 20));
    ctx.globalAlpha = 0.45 * Math.min(1, age / 0.25) * (1 - t);
    ctx.beginPath();
    ctx.arc(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d - t * len * 0.6, r, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.smoke;
    ctx.fill();
  }

  // Fireball: grows fast, then shrinks and fades.
  const fire = Math.max(0, 1 - age / 0.9);
  if (fire > 0) {
    const r = len * (0.5 + 1.6 * easeOut(age / 0.25)) * (0.6 + 0.4 * fire);
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    g.addColorStop(0, `rgba(255, 255, 230, ${fire})`);
    g.addColorStop(0.3, `rgba(255, 210, 63, ${fire})`);
    g.addColorStop(0.65, `rgba(255, 106, 43, ${0.85 * fire})`);
    g.addColorStop(1, 'rgba(255, 90, 79, 0)');
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
  }

  // Shock ring.
  const ring = Math.min(1, age / 0.6);
  if (ring < 1) {
    ctx.globalAlpha = 1 - ring;
    ctx.beginPath();
    ctx.arc(p.x, p.y, len * (0.6 + 3.2 * easeOut(ring)), 0, Math.PI * 2);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.5 * (1 - ring) + 0.5;
    ctx.stroke();
  }

  // Sparks: short streaks flying out and slowing down.
  const sparks = Math.min(1, age / 1.1);
  if (sparks < 1) {
    ctx.globalAlpha = 1 - sparks;
    ctx.lineCap = 'round';
    ctx.lineWidth = 2;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + rand(id, i + 30) * 0.4;
      const reach = len * (1 + 2.6 * rand(id, i + 40));
      const d1 = reach * easeOut(sparks), d0 = reach * easeOut(Math.max(0, sparks - 0.08));
      ctx.beginPath();
      ctx.moveTo(p.x + Math.cos(a) * d0, p.y + Math.sin(a) * d0);
      ctx.lineTo(p.x + Math.cos(a) * d1, p.y + Math.sin(a) * d1);
      ctx.strokeStyle = i % 3 ? '#ffd23f' : '#ff6a2b';
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** A repeatable pseudo-random number 0..1 for a boat and index, so each
 *  explosion has its own shape but doesn't flicker between frames. */
function rand(id: string, i: number): number {
  let h = 2166136261 ^ i;
  for (let k = 0; k < id.length; k++) h = Math.imul(h ^ id.charCodeAt(k), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

function drawName(
  ctx: CanvasRenderingContext2D, boat: Boat, p: { x: number; y: number },
  len: number, color: string, isPlayer: boolean, placed: Rect[], faint = false,
): void {
  const text = boat.wrecked ? `${boat.name.toUpperCase()} · WRECKED`
    : isPlayer ? `${boat.name.toUpperCase()} · ${boat.speedKn.toFixed(1)} KN`
    : boat.name.toUpperCase();
  ctx.font = '600 10px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.letterSpacing = '0.08em';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 14, h = 16;
  const y = p.y + len * 0.75 + 12;
  const rect = { x: p.x - w / 2, y: y - h / 2, w, h };
  if (placed.some(r => overlaps(r, rect))) return;
  placed.push(rect);
  if (faint) ctx.globalAlpha = 0.75; // ghosts
  ctx.beginPath();
  ctx.roundRect(p.x - w / 2, y - h / 2, w, h, h / 2);
  ctx.fillStyle = COLORS.labelBg;
  ctx.fill();
  ctx.strokeStyle = boat.wrecked ? COLORS.wrecked : isPlayer ? color : COLORS.labelBorder;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = boat.wrecked ? COLORS.wrecked : isPlayer ? COLORS.label : color;
  ctx.fillText(text, p.x, y + 0.5);
  ctx.letterSpacing = '0px';
  ctx.globalAlpha = 1;
}
