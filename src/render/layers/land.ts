import type { Layer } from '../renderer.ts';
import { COLORS } from '../colors.ts';
import { addPolygon } from '../path.ts';

// Shallows fade out from the shore: many faint bands, each drawn on top of the
// wider ones, so the colour builds up smoothly towards the land.
const SHALLOWS_M = 60;
const SHALLOW_BANDS = 10;
const BEACH_M = 6; // width of the light band inside the shore
/** The map imagery shows over the plain land colour at this strength. */
const IMAGERY_ALPHA = 0.85;

export const drawLand: Layer = (ctx, { world, imagery, overlays }, camera) => {
  if (world.land.length === 0) return;

  // All land as one path, so every shore gets exactly the same treatment.
  ctx.beginPath();
  for (const pts of world.land) addPolygon(ctx, pts);

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 1. Shallow water: wide, faint strokes centred on the shore. Their inner
  //    halves are hidden by the land fill below.
  ctx.strokeStyle = COLORS.shallows;
  for (let i = SHALLOW_BANDS; i > 0; i--) {
    ctx.lineWidth = 2 * SHALLOWS_M * i / SHALLOW_BANDS;
    ctx.stroke();
  }

  // 2. Surf line just outside the shore.
  ctx.strokeStyle = COLORS.surf;
  ctx.lineWidth = camera.px(5);
  ctx.stroke();

  // 3. The land itself, with satellite imagery on it (clipped to the land).
  ctx.fillStyle = COLORS.land;
  ctx.fill();
  if (imagery && overlays.imagery) {
    ctx.save();
    ctx.clip();
    ctx.globalAlpha = IMAGERY_ALPHA;
    imagery.draw(ctx, camera);
    ctx.restore();
  }

  // 4. Beach: a stroke clipped to the land, so only its inner half shows.
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = COLORS.beach;
  ctx.lineWidth = 2 * Math.max(BEACH_M, camera.px(2));
  ctx.stroke();
  ctx.restore();

  // 5. Crisp shoreline.
  ctx.strokeStyle = COLORS.coastEdge;
  ctx.lineWidth = camera.px(1);
  ctx.stroke();

  ctx.restore();
};
