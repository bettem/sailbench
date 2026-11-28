// The helm: how the boat is being steered and trimmed right now.
// Pure state, no DOM. Change it through the control API (src/api/controls.ts).

/** Furthest the rudder turns either way, in degrees. */
export const RUDDER_MAX_DEG = 35;

export interface Helm {
  /** Rudder angle in degrees: negative turns to port, positive to starboard. */
  rudderDeg: number;
  /** Sail trim from 0 (sheet fully eased) to 1 (sheeted all the way in). */
  trim: number;
}

export function createHelm(): Helm {
  return { rudderDeg: 0, trim: 0.5 };
}
