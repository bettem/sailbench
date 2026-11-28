// Which part of the world is on screen, and how to convert between
// world metres and screen pixels.

import type { Bounds } from '../sim/world.ts';

export interface CameraOptions {
  x?: number;
  y?: number;
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
}

/** How much of the locked area must stay on screen, in CSS pixels. */
const KEEP_VISIBLE_PX = 150;
/** Furthest zoom-out: the locked area fills this fraction of the screen. */
const MIN_LOCK_FILL = 0.5;

/** A camera position: centre (m) and zoom (CSS px per metre). */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

interface Animation {
  from: View;
  to: View;
  start: number;
  ms: number;
}

export class Camera {
  x: number;       // world point at the centre of the screen (m)
  y: number;
  zoom: number;    // CSS pixels per metre
  minZoom: number;
  maxZoom: number;
  /** If set, panning and zooming can never move this area fully off screen,
   *  and you can't zoom out past it filling MIN_LOCK_FILL of the screen. */
  lock: Bounds | null = null;
  private animation: Animation | null = null;

  constructor({ x = 0, y = 0, zoom = 1, minZoom = 0.01, maxZoom = 5 }: CameraOptions = {}) {
    this.x = x;
    this.y = y;
    this.zoom = zoom;
    this.minZoom = minZoom;
    this.maxZoom = maxZoom;
  }

  /** Set the canvas transform so later draw calls can use metres directly. */
  apply(ctx: CanvasRenderingContext2D): void {
    const dpr = window.devicePixelRatio || 1;
    const s = this.zoom * dpr;
    ctx.setTransform(
      s, 0, 0, s,
      ctx.canvas.width / 2 - this.x * s,
      ctx.canvas.height / 2 - this.y * s,
    );
  }

  /** Mouse position (CSS px) → world metres. */
  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: this.x + (sx - window.innerWidth / 2) / this.zoom,
      y: this.y + (sy - window.innerHeight / 2) / this.zoom,
    };
  }

  /** World metres → screen position (CSS px). */
  worldToScreen(x: number, y: number): { x: number; y: number } {
    return {
      x: (x - this.x) * this.zoom + window.innerWidth / 2,
      y: (y - this.y) * this.zoom + window.innerHeight / 2,
    };
  }

  /** The rectangle of world (metres) currently visible on screen. */
  visibleBounds(): Bounds {
    const topLeft = this.screenToWorld(0, 0);
    const bottomRight = this.screenToWorld(window.innerWidth, window.innerHeight);
    return { minX: topLeft.x, minY: topLeft.y, maxX: bottomRight.x, maxY: bottomRight.y };
  }

  /** A size in screen pixels, expressed in metres (stays constant on screen at any zoom). */
  px(n: number): number {
    return n / this.zoom;
  }

  /** The zoom-out limit right now. With a lock it depends on the window
   *  size, so it is worked out fresh each time rather than stored. */
  currentMinZoom(): number {
    if (!this.lock) return this.minZoom;
    return Math.max(this.minZoom, this.zoomToFit(this.lock, MIN_LOCK_FILL));
  }

  /** The zoom at which an area fills `fill` of the screen (in its tighter direction). */
  zoomToFit(area: Bounds, fill: number): number {
    return fill * Math.min(
      window.innerWidth / (area.maxX - area.minX),
      window.innerHeight / (area.maxY - area.minY),
    );
  }

  setZoom(zoom: number): void {
    this.zoom = zoom;
    this.clamp();
  }

  /** Move the view by a distance in screen pixels (e.g. a mouse drag). */
  panBy(dxPx: number, dyPx: number): void {
    this.animation = null; // the user takes over
    this.x -= dxPx / this.zoom;
    this.y -= dyPx / this.zoom;
    this.clamp();
  }

  /** Zoom by a factor, keeping the world point under screen position (sx, sy) still. */
  zoomAt(sx: number, sy: number, factor: number): void {
    this.animation = null;
    const before = this.screenToWorld(sx, sy);
    this.zoom = this.limitZoom(this.zoom * factor);
    const after = this.screenToWorld(sx, sy);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
    this.clamp();
  }

  /** The view that centres on an area, zoomed so it fills about `fill` of the screen. */
  fitView(area: Bounds, fill = 0.8): View {
    return {
      x: (area.minX + area.maxX) / 2,
      y: (area.minY + area.maxY) / 2,
      zoom: this.limitZoom(this.zoomToFit(area, fill)),
    };
  }

  /** Jump to a view that fits the area (see fitView). */
  fit(area: Bounds, fill = 0.8): void {
    this.animation = null;
    Object.assign(this, this.fitView(area, fill));
    this.clamp();
  }

  /** Zoom in or out about the centre of the screen, smoothly. */
  zoomBy(factor: number): void {
    const target = this.animation?.to ?? this;
    this.animateTo({ x: target.x, y: target.y, zoom: this.limitZoom(target.zoom * factor) });
  }

  /** Glide to a view over `ms` milliseconds. Call step() every frame. */
  animateTo(to: View, ms = 300): void {
    this.animation = { from: { x: this.x, y: this.y, zoom: this.zoom }, to, start: performance.now(), ms };
  }

  /** Advance any running animation. Call once per frame. */
  step(now = performance.now()): void {
    const a = this.animation;
    if (!a) return;
    const t = Math.min(1, (now - a.start) / a.ms);
    const e = 1 - (1 - t) ** 3; // ease out
    // Zoom is interpolated on a log scale so zooming in and out feel the same speed.
    this.zoom = a.from.zoom * (a.to.zoom / a.from.zoom) ** e;
    this.x = a.from.x + (a.to.x - a.from.x) * e;
    this.y = a.from.y + (a.to.y - a.from.y) * e;
    this.clamp();
    if (t === 1) this.animation = null;
  }

  canZoomIn(): boolean {
    return (this.animation?.to.zoom ?? this.zoom) < this.maxZoom - 1e-9;
  }

  canZoomOut(): boolean {
    return (this.animation?.to.zoom ?? this.zoom) > this.currentMinZoom() + 1e-9;
  }

  /** Pull the zoom back within limits, then the view back so at least
   *  KEEP_VISIBLE_PX of the locked area stays on screen. */
  clamp(): void {
    this.zoom = this.limitZoom(this.zoom);
    if (!this.lock) return;
    const halfW = window.innerWidth / 2 / this.zoom;
    const halfH = window.innerHeight / 2 / this.zoom;
    // Never ask for more than the area itself or half the screen.
    const keepX = Math.min(this.px(KEEP_VISIBLE_PX), this.lock.maxX - this.lock.minX, halfW);
    const keepY = Math.min(this.px(KEEP_VISIBLE_PX), this.lock.maxY - this.lock.minY, halfH);
    this.x = clamp(this.x, this.lock.minX - halfW + keepX, this.lock.maxX + halfW - keepX);
    this.y = clamp(this.y, this.lock.minY - halfH + keepY, this.lock.maxY + halfH - keepY);
  }

  limitZoom(zoom: number): number {
    const min = this.currentMinZoom();
    return clamp(zoom, min, Math.max(min, this.maxZoom));
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
