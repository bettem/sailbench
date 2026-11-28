// Satellite imagery on the land: Esri World Imagery tiles, placed by their
// latitude/longitude onto the map's metres and drawn only inside the land
// (the water stays the game's own).
//
// Esri allows these tiles in apps like this one with the credit shown on
// screen (IMAGERY_CREDIT; main.ts shows it). A public or commercial release
// needs an ArcGIS developer key (the free tier covers small use). Requests
// are kept light: only what's on screen, a few at a time, cached. Without a
// network the land is simply drawn plain.

import type { Camera } from './camera.ts';
import { projection, type GeoBox } from '../geo.ts';

const TILE_URL = (z: number, x: number, y: number) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
/** Must be shown whenever the imagery is. */
export const IMAGERY_CREDIT = 'Imagery © Esri, Maxar, Earthstar Geographics';
const MIN_Z = 10;
const MAX_Z = 18;
/** Never ask for more tiles than this for one view (zoom level drops instead). */
const MAX_TILES_IN_VIEW = 64;
/** Downloads at once. */
const MAX_LOADING = 6;
/** Tiles kept in memory. */
const CACHE_SIZE = 400;
/** How far back up to look for a coarser tile to stand in while one loads. */
const FALLBACK_LEVELS = 5;

export interface Imagery {
  readonly credit: string;
  /** Draw the tiles under the current path's clip, in world coordinates (metres). */
  draw(ctx: CanvasRenderingContext2D, camera: Camera): void;
}

const lonToTile = (lon: number, n: number) => (lon + 180) / 360 * n;
const latToTile = (lat: number, n: number) => {
  const r = lat * Math.PI / 180;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
};
const tileToLon = (x: number, n: number) => x / n * 360 - 180;
const tileToLat = (y: number, n: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;

export function createImagery(geo: GeoBox): Imagery {
  const { project, unproject } = projection(geo);
  const metresPerTilePxAtZ0 = 156543.03 * Math.cos(((geo.north + geo.south) / 2) * Math.PI / 180);

  type Tile = { img: HTMLImageElement; state: 'queued' | 'loading' | 'ready' | 'failed' };
  const tiles = new Map<string, Tile>(); // insertion order = least recently used first
  const queue: string[] = [];
  let loading = 0;

  const pump = () => {
    while (loading < MAX_LOADING && queue.length) {
      const key = queue.pop()!; // newest first: what's on screen now
      const t = tiles.get(key);
      if (!t || t.state !== 'queued') continue;
      t.state = 'loading';
      loading++;
      const [z, x, y] = key.split('/').map(Number);
      t.img.onload = () => { t.state = 'ready'; loading--; pump(); };
      t.img.onerror = () => { t.state = 'failed'; loading--; pump(); };
      t.img.src = TILE_URL(z, x, y);
    }
  };

  /** The tile if it's ready; otherwise ask for it. */
  const get = (z: number, x: number, y: number, request: boolean): HTMLImageElement | null => {
    const key = `${z}/${x}/${y}`;
    let t = tiles.get(key);
    if (t) {
      tiles.delete(key); tiles.set(key, t); // recently used
      if (request && t.state === 'queued') queue.push(key); // still wanted
    } else if (request) {
      t = { img: new Image(), state: 'queued' };
      tiles.set(key, t);
      queue.push(key);
      if (tiles.size > CACHE_SIZE) {
        for (const [k, old] of tiles) { if (old.state !== 'loading') { tiles.delete(k); break; } }
      }
    }
    return t?.state === 'ready' ? t.img : null;
  };

  return {
    credit: IMAGERY_CREDIT,
    draw(ctx, camera) {
      const view = camera.visibleBounds();
      const [north, west] = unproject(view.minX, view.minY);
      const [south, east] = unproject(view.maxX, view.maxY);
      const sharpness = Math.sqrt(Math.min(2, window.devicePixelRatio || 1));
      let z = Math.round(Math.log2(metresPerTilePxAtZ0 * camera.zoom * sharpness));
      z = Math.max(MIN_Z, Math.min(MAX_Z, z));
      let range = (zz: number) => {
        const n = 2 ** zz;
        return { n, x0: Math.floor(lonToTile(west, n)), x1: Math.floor(lonToTile(east, n)),
          y0: Math.floor(latToTile(north, n)), y1: Math.floor(latToTile(south, n)) };
      };
      let r = range(z);
      while (z > MIN_Z && (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) > MAX_TILES_IN_VIEW) r = range(--z);

      queue.length = 0; // forget requests for tiles no longer on screen
      for (let y = r.y0; y <= r.y1; y++) {
        for (let x = r.x0; x <= r.x1; x++) {
          // Where this tile goes, in metres.
          const [ax, ay] = project([tileToLat(y, r.n), tileToLon(x, r.n)]);
          const [bx, by] = project([tileToLat(y + 1, r.n), tileToLon(x + 1, r.n)]);
          const img = get(z, x, y, true);
          if (img) { ctx.drawImage(img, ax, ay, bx - ax, by - ay); continue; }
          // Not here yet: stretch the part of a coarser tile that covers it.
          for (let d = 1; d <= FALLBACK_LEVELS && z - d >= 0; d++) {
            const parent = get(z - d, x >> d, y >> d, false);
            if (!parent) continue;
            const size = 256 / 2 ** d;
            ctx.drawImage(parent, (x - ((x >> d) << d)) * size, (y - ((y >> d) << d)) * size, size, size, ax, ay, bx - ax, by - ay);
            break;
          }
        }
      }
      // A slightly coarser level too, so zooming out has something to show.
      if (z - 1 >= MIN_Z) {
        const rc = range(z - 1);
        for (let y = rc.y0; y <= rc.y1; y++) for (let x = rc.x0; x <= rc.x1; x++) get(z - 1, x, y, true);
      }
      queue.reverse(); // so the current level's tiles (queued first) are fetched first
      pump();
    },
  };
}
