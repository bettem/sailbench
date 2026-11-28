import type { Layer } from '../renderer.ts';
import { COLORS } from '../colors.ts';

const SPACING = 100; // metres

// The grid is infinite: we only draw the lines that fall inside the
// visible area, snapped to multiples of SPACING so they don't move
// when the camera pans.
export const drawGrid: Layer = (ctx, _state, camera) => {
  const { minX, minY, maxX, maxY } = camera.visibleBounds();
  const startX = Math.floor(minX / SPACING) * SPACING;
  const startY = Math.floor(minY / SPACING) * SPACING;

  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = camera.px(1);

  // One path for all lines, drawn with a single stroke(): much faster.
  ctx.beginPath();
  for (let x = startX; x <= maxX; x += SPACING) {
    ctx.moveTo(x, minY);
    ctx.lineTo(x, maxY);
  }
  for (let y = startY; y <= maxY; y += SPACING) {
    ctx.moveTo(minX, y);
    ctx.lineTo(maxX, y);
  }
  ctx.stroke();
};
