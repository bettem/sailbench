// Sails a boat from a run file's recorded instructions, inside a normal race.
//
// The app uses this to show a saved LLM race: the same race is set up from
// the run file (weather, fleet), and every sim step the recorded controls are
// applied on the step they were given, exactly as the MCP session did. So
// what you watch is the race that was scored.

import type { Boat } from '../sim/boat.ts';
import { findBoat, STEP_S, type Race } from '../sim/race.ts';
import { angleDiff } from '../sim/physics.ts';
import { RUDDER_MAX_DEG } from '../sim/helm.ts';
import { createControls } from '../api/controls.ts';
import type { RunFile } from './session.ts';

/** Heading hold: rudder degrees per degree off course (same as the autopilot). */
const HOLD_GAIN = 1.5;

/** The rudder angle that steers `boat` toward `headingDeg` (the heading hold). */
export function holdRudder(boat: Boat, headingDeg: number): number {
  const rudder = angleDiff(headingDeg, boat.headingDeg) * HOLD_GAIN;
  return Math.max(-RUDDER_MAX_DEG, Math.min(RUDDER_MAX_DEG, rudder));
}

export interface Replayer {
  /** Apply this step's controls. Call before every stepRace, like an autopilot. */
  update(): void;
  /** True once a run that was given up has reached the point where it retired. */
  retired(): boolean;
}

export function createReplayer(race: Race, run: Pick<RunFile, 'boatId' | 'instructions' | 'result'>): Replayer {
  const boat = findBoat(race, run.boatId);
  const controls = createControls(boat.helm);
  const list = [...run.instructions].sort((a, b) => a.step - b.step);
  let next = 0;
  let hold: number | null = null;
  let lastStep = -1;
  const step = () => Math.round(race.time / STEP_S);
  const retired = () => run.result.status === 'dnf' && step() >= run.result.endStep;

  return {
    retired,
    update() {
      const now = step();
      if (now < lastStep) { next = 0; hold = null; } // the race was reset
      lastStep = now;
      if (retired()) { // gave up here: let go of the controls
        hold = null;
        controls.setRudder(0);
        return;
      }
      for (; next < list.length && list[next].step <= now; next++) {
        const { headingDeg, rudderDeg, trim } = list[next];
        if (headingDeg !== undefined) hold = headingDeg;
        if (rudderDeg !== undefined) controls.setRudder(rudderDeg);
        if (trim !== undefined) controls.setTrim(trim);
      }
      if (hold !== null && !boat.wrecked) boat.helm.rudderDeg = holdRudder(boat, hold);
    },
  };
}
