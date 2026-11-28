import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Camera } from '../src/render/camera.ts';

// Camera reads the screen size from `window`; fake one for Node.
function setScreen(w: number, h: number) {
  vi.stubGlobal('window', { innerWidth: w, innerHeight: h, devicePixelRatio: 1 });
}

// A 1000 x 500 m course.
const course = { minX: 0, minY: 0, maxX: 1000, maxY: 500 };

describe('Camera zoom-out limit', () => {
  beforeEach(() => setScreen(1000, 1000));

  it('stops zooming out when the course fills half the screen', () => {
    const camera = new Camera();
    camera.lock = course;
    camera.setZoom(0.0001);
    // Width is the tighter direction: 1000 px / 1000 m = 1 px/m to fill, so 0.5 at half.
    expect(camera.zoom).toBeCloseTo(0.5);
    camera.zoomAt(500, 500, 0.1);
    expect(camera.zoom).toBeCloseTo(0.5);
  });

  it('still lets you zoom in', () => {
    const camera = new Camera();
    camera.lock = course;
    camera.setZoom(2);
    expect(camera.zoom).toBe(2);
  });

  it('follows the window size', () => {
    const camera = new Camera();
    camera.lock = course;
    camera.setZoom(0.0001);
    setScreen(2000, 1000); // now height is tighter: 1000 px / 500 m = 2, half = 1
    camera.clamp();
    expect(camera.zoom).toBeCloseTo(1);
  });

  it('keeps part of the course on screen when panning away', () => {
    const camera = new Camera();
    camera.lock = course;
    camera.fit(course);
    camera.panBy(-1e6, -1e6); // drag far to the left and up
    const view = camera.visibleBounds();
    expect(view.minX).toBeLessThan(course.maxX);
    expect(view.minY).toBeLessThan(course.maxY);
  });
});
