import type { Layer } from '../renderer.ts';
import { COLORS } from '../colors.ts';
import { tracePolygon } from '../path.ts';

// Exclusion zone: dashed red outline. Racecourse: tinted area with a solid edge.
export const drawZones: Layer = (ctx, { world }, camera) => {
  if (world.exclusionZone) {
    tracePolygon(ctx, world.exclusionZone);
    ctx.strokeStyle = COLORS.exclusionZone;
    ctx.lineWidth = camera.px(2);
    ctx.setLineDash([camera.px(10), camera.px(6)]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (world.racecourse) {
    tracePolygon(ctx, world.racecourse);
    ctx.fillStyle = COLORS.racecourseFill;
    ctx.fill();
    ctx.strokeStyle = COLORS.racecourse;
    ctx.lineWidth = camera.px(2);
    ctx.stroke();
  }
};
