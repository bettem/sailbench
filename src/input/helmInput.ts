import type { Controls } from '../api/controls.ts';
import { helmHitTest, helmSliderValue, type HelmSlider } from '../render/hud/helm.ts';

// Drag the helm HUD's rudder and trim sliders. Presses anywhere on the HUD
// are kept from reaching the map, so you don't pan by accident.
// Must be attached BEFORE attachPanZoom so it sees presses first.

export function attachHelmInput(canvas: HTMLCanvasElement, controls: Controls): void {
  let dragging: HelmSlider | null = null;
  const screen = () => ({ height: window.innerHeight });
  const point = (e: PointerEvent | WheelEvent) => ({ x: e.clientX, y: e.clientY });

  const apply = (slider: HelmSlider, e: PointerEvent) => {
    const v = helmSliderValue(screen(), slider, point(e));
    if (slider === 'rudder') controls.setRudder(v);
    else controls.setTrim(v);
  };

  canvas.addEventListener('pointerdown', e => {
    const hit = helmHitTest(screen(), point(e));
    if (!hit) return;
    e.stopImmediatePropagation(); // keep it from panning the map
    if (hit === 'hud') return;
    dragging = hit;
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = 'grabbing';
    apply(hit, e);
  });

  canvas.addEventListener('pointermove', e => {
    if (dragging) {
      e.stopImmediatePropagation();
      apply(dragging, e);
      return;
    }
    // Hover feedback.
    const hit = helmHitTest(screen(), point(e));
    canvas.style.cursor = hit === 'rudder' || hit === 'trim' ? 'grab' : '';
  });

  const end = (e: PointerEvent) => {
    if (!dragging) return;
    e.stopImmediatePropagation();
    dragging = null;
    canvas.style.cursor = '';
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  // Don't zoom the map when scrolling over the HUD.
  canvas.addEventListener('wheel', e => {
    if (helmHitTest(screen(), point(e))) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, { passive: false });
}
