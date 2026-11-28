// Wind and current overlays: small arrows on a grid, showing which way the
// air and water are moving and how fast. Arrow length grows with speed.
//
// The grid is pinned to the world (so arrows don't slide as you pan), and
// its spacing doubles or halves with zoom so there are always about the
// same number of arrows on screen. Drawn in screen pixels so arrows stay
// the same size at any zoom.

import type { Layer } from '../renderer.ts';
import type { Camera } from '../camera.ts';
import type { Vec } from '../../sim/environment.ts';
import { COLORS } from '../colors.ts';

const SPACING_PX = 70;        // rough gap between arrows on screen
const WIND_PX_PER_KN = 2.2;   // 15 kn → 33 px
const CURRENT_PX_PER_KN = 24; // 1 kn → 24 px
const MAX_LEN = 0.85;         // arrows never longer than this fraction of the spacing
const HEAD_PX = 5;

export const drawWindFlow: Layer = (ctx, { environment, race, overlays }, camera) => {
  if (!overlays.wind) return;
  drawArrows(ctx, camera, 0, (x, y) => environment.windVectorAt(x, y, race.time), WIND_PX_PER_KN, COLORS.windFlow, 1.5);
};

export const drawCurrentFlow: Layer = (ctx, { environment, race, overlays }, camera) => {
  if (!overlays.current) return;
  // Offset by half a cell so current arrows sit between wind arrows.
  drawArrows(ctx, camera, 0.5, (x, y) => environment.currentVectorAt(x, y, race.time), CURRENT_PX_PER_KN, COLORS.currentFlow, 2);
};

function drawArrows(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  offset: number,
  field: (x: number, y: number) => Vec,
  pxPerKn: number,
  color: string,
  width: number,
): void {
  // Spacing in metres: a power of two, so zooming swaps between neat grids.
  const spacing = 2 ** Math.round(Math.log2(SPACING_PX / camera.zoom));
  const maxLen = spacing * camera.zoom * MAX_LEN;
  const { minX, minY, maxX, maxY } = camera.visibleBounds();

  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // CSS pixels
  ctx.beginPath();
  for (let gx = (Math.floor(minX / spacing - offset) + offset) * spacing; gx <= maxX + spacing; gx += spacing) {
    for (let gy = (Math.floor(minY / spacing - offset) + offset) * spacing; gy <= maxY + spacing; gy += spacing) {
      const v = field(gx, gy);
      const kn = Math.hypot(v.x, v.y);
      const len = Math.min(maxLen, kn * pxPerKn);
      if (len < 3) continue;
      const dx = v.x / kn, dy = v.y / kn;
      const p = camera.worldToScreen(gx, gy);
      // Centred on the grid point, from tail to tip.
      const tx = p.x - dx * len / 2, ty = p.y - dy * len / 2;
      const hx = p.x + dx * len / 2, hy = p.y + dy * len / 2;
      const head = Math.min(HEAD_PX, len * 0.45);
      ctx.moveTo(tx, ty);
      ctx.lineTo(hx, hy);
      // Arrowhead: two short strokes back from the tip.
      ctx.moveTo(hx - dx * head - dy * head * 0.7, hy - dy * head + dx * head * 0.7);
      ctx.lineTo(hx, hy);
      ctx.lineTo(hx - dx * head + dy * head * 0.7, hy - dy * head - dx * head * 0.7);
    }
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}
