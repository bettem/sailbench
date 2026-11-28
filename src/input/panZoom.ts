import type { Camera } from '../render/camera.ts';

// Drag to pan, mouse wheel to zoom towards the cursor.
// The camera itself keeps the course on screen.

export function attachPanZoom(canvas: HTMLCanvasElement, camera: Camera): void {
  let drag: { x: number; y: number } | null = null;

  canvas.addEventListener('pointerdown', e => {
    drag = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    camera.panBy(e.clientX - drag.x, e.clientY - drag.y);
    drag = { x: e.clientX, y: e.clientY };
  });

  const endDrag = () => { drag = null; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    camera.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.001));
  }, { passive: false });
}
