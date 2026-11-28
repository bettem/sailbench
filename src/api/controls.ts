// The control API: the single way anything steers the boat.
// The HUD sliders call these now; keyboard input and LLM agents will call
// the same functions later.

import { RUDDER_MAX_DEG, type Helm } from '../sim/helm.ts';

export interface Controls {
  /** Set the rudder angle in degrees (negative = port). Clamped to ±RUDDER_MAX_DEG. */
  setRudder(angleDeg: number): void;
  /** Set the sail trim from 0 (eased) to 1 (sheeted in). Clamped. */
  setTrim(trim: number): void;
}

export function createControls(helm: Helm): Controls {
  return {
    setRudder(angleDeg) {
      if (Number.isNaN(angleDeg)) return;
      helm.rudderDeg = Math.max(-RUDDER_MAX_DEG, Math.min(RUDDER_MAX_DEG, angleDeg));
    },
    setTrim(trim) {
      if (Number.isNaN(trim)) return;
      helm.trim = Math.max(0, Math.min(1, trim));
    },
  };
}
