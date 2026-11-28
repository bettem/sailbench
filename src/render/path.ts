import type { Polygon } from '../sim/world.ts';

/** Add a closed polygon to the current path (call beginPath first). */
export function addPolygon(ctx: CanvasRenderingContext2D, pts: Polygon): void {
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

/** Start a new closed path tracing the polygon (call fill/stroke after). */
export function tracePolygon(ctx: CanvasRenderingContext2D, pts: Polygon): void {
  ctx.beginPath();
  addPolygon(ctx, pts);
}
