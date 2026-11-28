import type { Layer } from '../renderer.ts';
import { COLORS } from '../colors.ts';

const FADE = 300; // metres: how far past the map edge water fades into deep water

// The map is solid water; outside it, the colour fades to deep water.
// Sides use linear gradients and corners use radial ones. They meet
// seamlessly because both give the same colour along the shared edge.
export const drawWater: Layer = (ctx, { world }, camera) => {
  const { width: w, height: h } = world;
  // Each piece overlaps its neighbours by a pixel so no hairline seams
  // show at the joins. The gradients clamp, so the overlap is invisible.
  const o = camera.px(1);

  ctx.fillStyle = COLORS.water;
  ctx.fillRect(0, 0, w, h);

  // Sides: gradient runs from the map edge (x0,y0) outwards to (x1,y1).
  const side = (x: number, y: number, rw: number, rh: number,
                x0: number, y0: number, x1: number, y1: number) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, COLORS.water);
    g.addColorStop(1, COLORS.deepWater);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, rw, rh);
  };
  side(0, -FADE, w, FADE + o, 0, 0, 0, -FADE);    // north
  side(0, h - o, w, FADE + o, 0, h, 0, h + FADE); // south
  side(-FADE, 0, FADE + o, h, 0, 0, -FADE, 0);    // west
  side(w - o, 0, FADE + o, h, w, 0, w + FADE, 0); // east

  // Corners: radial gradient centred on the map corner (cx,cy).
  const corner = (cx: number, cy: number, x: number, y: number) => {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, FADE);
    g.addColorStop(0, COLORS.water);
    g.addColorStop(1, COLORS.deepWater);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, FADE + o, FADE + o);
  };
  corner(0, 0, -FADE, -FADE);       // north-west
  corner(w, 0, w - o, -FADE);       // north-east
  corner(0, h, -FADE, h - o);       // south-west
  corner(w, h, w - o, h - o);       // south-east
};
