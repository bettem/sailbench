import type { World } from '../sim/world.ts';
import type { Boat } from '../sim/boat.ts';
import type { Race } from '../sim/race.ts';
import type { Environment } from '../sim/environment.ts';
import type { Camera } from './camera.ts';
import { COLORS } from './colors.ts';
import { drawWater } from './layers/water.ts';
import { drawGrid } from './layers/grid.ts';
import { drawLand } from './layers/land.ts';
import { drawZones } from './layers/zones.ts';
import { drawCourse } from './layers/course.ts';
import { drawCurrentFlow, drawWindFlow } from './layers/flow.ts';
import { drawBoats } from './layers/boats.ts';
import { drawSeaState } from './layers/seaState.ts';
import { drawHelm } from './hud/helm.ts';
import type { Imagery } from './imagery.ts';

/** Which optional overlays are switched on (toggled from the toolbar). */
export interface Overlays {
  wind: boolean;
  current: boolean;
  /** Satellite imagery on the land. */
  imagery: boolean;
}

/** Everything there is to draw each frame. */
export interface GameState {
  world: World;
  environment: Environment;
  race: Race;
  /** The boat the HUD shows: the one this screen's player sails (none if the player is off). */
  player: Boat | null;
  /** Map imagery for the land, if the map has a location. */
  imagery: Imagery | null;
  /** Saved runs sailing alongside: drawn faintly, never part of the race. */
  ghosts: Boat[];
  overlays: Overlays;
}

/** A draw layer: paints one kind of thing, in world metres. */
export type Layer = (ctx: CanvasRenderingContext2D, state: GameState, camera: Camera) => void;

/** A HUD layer: fixed to the screen, drawn in CSS pixels. Doesn't move with the camera. */
export type HudLayer = (ctx: CanvasRenderingContext2D, state: GameState, screen: { width: number; height: number }) => void;

// Layers are drawn back to front. To add something,
// write a new layer file and add it here.
const LAYERS: Layer[] = [drawWater, drawSeaState, drawGrid, drawCurrentFlow, drawLand, drawZones, drawWindFlow, drawCourse, drawBoats];

// Drawn last, on top of the world, after resetting the transform.
const HUD: HudLayer[] = [drawHelm];

export function createRenderer(ctx: CanvasRenderingContext2D, camera: Camera): (state: GameState) => void {
  return function render(state: GameState): void {
    // Reset the transform and clear the whole screen to "deep water".
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLORS.deepWater;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

    camera.apply(ctx);
    // Each layer gets a clean context: save/restore stops one layer's
    // settings (fonts, alignment, dashes…) leaking into the next.
    for (const layer of LAYERS) {
      ctx.save();
      layer(ctx, state, camera);
      ctx.restore();
    }

    // HUD: reset to plain screen pixels so it stays put while the camera moves.
    const dpr = window.devicePixelRatio || 1;
    const screen = { width: window.innerWidth, height: window.innerHeight };
    for (const hud of HUD) {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      hud(ctx, state, screen);
      ctx.restore();
    }
  };
}
