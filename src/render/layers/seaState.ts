// The wind and current, shown on the water itself (always on):
//
// - Puffs and lulls: the water darkens where the wind is stronger and
//   lightens where it's lighter, as gusts look on real water. The patches
//   drift downwind, because the wind field does.
// - Ripples: faint dashes skimming downwind, faster in more wind.
// - Current: pale streaks drifting with the water, longer and quicker where
//   the current is stronger, still near the shore.
//
// Ripples and streaks are particles living in world metres (so they stay
// put on the water as you pan), but move at a set number of screen pixels
// per knot, so they're visible at every zoom. They're decoration only:
// they move in real time, sampling the wind and current at the race time.
// Drawn under the land, so nothing shows ashore.

import type { Layer } from '../renderer.ts';
import type { Camera } from '../camera.ts';
import type { Vec } from '../../sim/environment.ts';
import { COLORS } from '../colors.ts';

const PUFF_CELL_PX = 28;        // resolution of the puff shading, screen px
const PUFF_REFRESH_MS = 250;    // the wind changes slowly: rebuild the shading this often
const PUFF_MARGIN = 0.25;       // shade this much extra around the screen, so small pans reuse it
const RIPPLES = 220;
const RIPPLE_PX_PER_KN = 4;     // screen px per second, per knot of wind
const STREAKS = 240;
const STREAK_PX_PER_KN = 22;    // screen px per second, per knot of current
const STREAK_TRAIL_S = 0.9;     // a streak's tail shows where it was this long ago
// Caps, so even very strong settings stay readable on screen.
const MAX_SPEED_PX = 140;       // per second
const MAX_RIPPLE_PX = 16;
const MAX_STREAK_PX = 26;

interface Particle { x: number; y: number; age: number; life: number }

const ripples: Particle[] = [];
const streaks: Particle[] = [];
let lastFrame = 0;
/** The puff shading, built for an area of the world a little bigger than the screen. */
let puffs: { canvas: HTMLCanvasElement; minX: number; minY: number; maxX: number; maxY: number; zoom: number; built: number } | null = null;

const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const drawSeaState: Layer = (ctx, { world, environment, race }, camera) => {
  const now = performance.now();
  const dt = reducedMotion ? 0 : Math.min(0.1, (now - lastFrame) / 1000 || 0);
  lastFrame = now;
  const t = race.time;

  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // CSS pixels

  // Puffs: how far the wind is above or below the base, as a share of the
  // configured variation (-1 = lightest lull, +1 = strongest puff).
  const variation = environment.settings.wind.speedVariation;
  if (variation > 0) {
    drawPuffs(ctx, camera, (x, y) => (environment.windAt(x, y, t).speedKn / (world.wind.speedKn || 1) - 1) / variation);
  }
  drawParticles(ctx, camera, ripples, RIPPLES, dt, (x, y) => environment.windVectorAt(x, y, t), RIPPLE_PX_PER_KN, 'ripple');
  drawParticles(ctx, camera, streaks, STREAKS, dt, (x, y) => environment.currentVectorAt(x, y, t), STREAK_PX_PER_KN, 'streak');
};

/**
 * Shade the water by wind strength: a small image (one pixel per cell)
 * stretched smoothly over the area. Building it samples the wind a few
 * thousand times, so it's cached and only rebuilt every PUFF_REFRESH_MS,
 * or when the view zooms or pans past the shaded area.
 */
function drawPuffs(ctx: CanvasRenderingContext2D, camera: Camera, gust: (x: number, y: number) => number): void {
  const view = camera.visibleBounds();
  const now = performance.now();
  const stale = !puffs
    || now - puffs.built > PUFF_REFRESH_MS
    || Math.abs(Math.log(camera.zoom / puffs.zoom)) > 0.2
    || view.minX < puffs.minX || view.minY < puffs.minY || view.maxX > puffs.maxX || view.maxY > puffs.maxY;
  if (stale) puffs = buildPuffs(camera, view, gust, now, puffs?.canvas);

  const p = puffs!;
  const a = camera.worldToScreen(p.minX, p.minY), b = camera.worldToScreen(p.maxX, p.maxY);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Each image pixel is the sample at a cell's corner: shift by half a cell so samples land in place.
  const cw = (b.x - a.x) / (p.canvas.width - 1), ch = (b.y - a.y) / (p.canvas.height - 1);
  ctx.drawImage(p.canvas, a.x - cw / 2, a.y - ch / 2, cw * p.canvas.width, ch * p.canvas.height);
}

function buildPuffs(
  camera: Camera, view: { minX: number; minY: number; maxX: number; maxY: number },
  gust: (x: number, y: number) => number, now: number, reuse?: HTMLCanvasElement,
): NonNullable<typeof puffs> {
  const padX = (view.maxX - view.minX) * PUFF_MARGIN, padY = (view.maxY - view.minY) * PUFF_MARGIN;
  const minX = view.minX - padX, minY = view.minY - padY, maxX = view.maxX + padX, maxY = view.maxY + padY;
  const cell = PUFF_CELL_PX / camera.zoom; // metres
  const cols = Math.ceil((maxX - minX) / cell) + 1, rows = Math.ceil((maxY - minY) / cell) + 1;

  const canvas = reuse ?? document.createElement('canvas');
  if (canvas.width !== cols || canvas.height !== rows) { canvas.width = cols; canvas.height = rows; }
  const pctx = canvas.getContext('2d')!;
  const img = pctx.createImageData(cols, rows);
  const [dr, dg, db] = COLORS.puff, [lr, lg, lb] = COLORS.lull;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const g = Math.max(-1, Math.min(1, gust(minX + c * cell, minY + r * cell)));
      const i = (r * cols + c) * 4;
      if (g >= 0) { img.data[i] = dr; img.data[i + 1] = dg; img.data[i + 2] = db; img.data[i + 3] = 255 * COLORS.puffAlpha * g; }
      else { img.data[i] = lr; img.data[i + 1] = lg; img.data[i + 2] = lb; img.data[i + 3] = 255 * COLORS.lullAlpha * -g; }
    }
  }
  pctx.putImageData(img, 0, 0);
  return { canvas, minX, minY, maxX: minX + (cols - 1) * cell, maxY: minY + (rows - 1) * cell, zoom: camera.zoom, built: now };
}

function drawParticles(
  ctx: CanvasRenderingContext2D, camera: Camera, list: Particle[], count: number, dt: number,
  field: (x: number, y: number) => Vec, pxPerKn: number, kind: 'ripple' | 'streak',
): void {
  const { minX, minY, maxX, maxY } = camera.visibleBounds();
  const spawn = (p: Particle, fresh: boolean) => {
    p.x = minX + Math.random() * (maxX - minX);
    p.y = minY + Math.random() * (maxY - minY);
    p.life = kind === 'ripple' ? 1.2 + Math.random() * 1.6 : 2.5 + Math.random() * 3;
    p.age = fresh ? Math.random() * p.life : 0; // stagger the first batch
  };
  while (list.length < count) { const p = { x: 0, y: 0, age: 0, life: 1 }; spawn(p, true); list.push(p); }

  const mPerKn = pxPerKn / camera.zoom; // metres per second, per knot, at this zoom
  ctx.lineCap = 'round';
  ctx.lineWidth = kind === 'ripple' ? 1 : 1.5;
  ctx.strokeStyle = kind === 'ripple' ? COLORS.ripple : COLORS.streak;

  for (const p of list) {
    p.age += dt;
    const off = p.x < minX || p.x > maxX || p.y < minY || p.y > maxY;
    if (p.age >= p.life || off) { spawn(p, false); continue; }
    const v = field(p.x, p.y);
    const kn = Math.hypot(v.x, v.y);
    if (kind === 'streak' && kn < 0.05) { p.age = p.life; continue; } // slack water: fade out, respawn
    const slow = Math.min(1, MAX_SPEED_PX / (kn * pxPerKn)); // cap the on-screen speed
    p.x += v.x * mPerKn * slow * dt;
    p.y += v.y * mPerKn * slow * dt;

    // Fade in and out over the particle's life.
    const fade = Math.sin(Math.PI * (p.age / p.life));
    const head = camera.worldToScreen(p.x, p.y);
    const len = kind === 'ripple'
      ? Math.min(MAX_RIPPLE_PX, 3 + kn * 0.45)
      : Math.min(MAX_STREAK_PX, kn * pxPerKn * STREAK_TRAIL_S);
    const ux = v.x / (kn || 1), uy = v.y / (kn || 1);
    ctx.globalAlpha = fade;
    ctx.beginPath();
    ctx.moveTo(head.x - ux * len, head.y - uy * len);
    ctx.lineTo(head.x, head.y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
