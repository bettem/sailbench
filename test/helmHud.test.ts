import { describe, it, expect } from 'vitest';
import { helmCentre, helmHitTest, helmSliderValue } from '../src/render/hud/helm.ts';

// The HUD's slider geometry: what a press hits and what value it means.
const screen = { height: 800 };
const c = helmCentre(screen);
const onArc = (bearing: number) => {
  const a = bearing * Math.PI / 180;
  return { x: c.x + Math.sin(a) * 74, y: c.y - Math.cos(a) * 74 };
};

describe('helm HUD geometry', () => {
  it('hits the rudder on the left and the trim on the right', () => {
    expect(helmHitTest(screen, onArc(270))).toBe('rudder');
    expect(helmHitTest(screen, onArc(90))).toBe('trim');
    expect(helmHitTest(screen, c)).toBe('hud');
    expect(helmHitTest(screen, { x: c.x + 500, y: c.y })).toBeNull();
  });

  it('maps the rudder arc: top is port, bottom starboard, middle centred', () => {
    expect(helmSliderValue(screen, 'rudder', onArc(270))).toBe(0);
    expect(helmSliderValue(screen, 'rudder', onArc(315))).toBeCloseTo(-35);
    expect(helmSliderValue(screen, 'rudder', onArc(225))).toBeCloseTo(35);
  });

  it('maps the trim arc: bottom eased, top sheeted in', () => {
    expect(helmSliderValue(screen, 'trim', onArc(135))).toBeCloseTo(0);
    expect(helmSliderValue(screen, 'trim', onArc(90))).toBeCloseTo(0.5);
    expect(helmSliderValue(screen, 'trim', onArc(45))).toBeCloseTo(1);
  });
});
