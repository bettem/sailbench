import { describe, it, expect } from 'vitest';
import { createHelm, RUDDER_MAX_DEG } from '../src/sim/helm.ts';
import { createControls } from '../src/api/controls.ts';

describe('controls', () => {
  it('starts centred with the sail half trimmed', () => {
    expect(createHelm()).toEqual({ rudderDeg: 0, trim: 0.5 });
  });

  it('sets and clamps the rudder', () => {
    const helm = createHelm();
    const controls = createControls(helm);
    controls.setRudder(-12);
    expect(helm.rudderDeg).toBe(-12);
    controls.setRudder(90);
    expect(helm.rudderDeg).toBe(RUDDER_MAX_DEG);
    controls.setRudder(-90);
    expect(helm.rudderDeg).toBe(-RUDDER_MAX_DEG);
    controls.setRudder(NaN);
    expect(helm.rudderDeg).toBe(-RUDDER_MAX_DEG);
  });

  it('sets and clamps the trim', () => {
    const helm = createHelm();
    const controls = createControls(helm);
    controls.setTrim(0.8);
    expect(helm.trim).toBe(0.8);
    controls.setTrim(2);
    expect(helm.trim).toBe(1);
    controls.setTrim(-1);
    expect(helm.trim).toBe(0);
  });
});
