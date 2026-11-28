// Ghost boats: every saved run in runs/, sailing alongside the live race.
//
// A ghost can't touch anything. Each one re-sails its run in a private copy
// of the race it was recorded in (that run's weather settings and fleet,
// with its own Greg), so it follows exactly the track that was scored.
// Only its boat is shown in the live race; the live race's physics never
// see it, so you and Greg sail exactly as if it weren't there.
//
// Call step() after every live race step and reset() when the race resets,
// so the ghosts keep to the same race clock.

import type { World } from '../sim/world.ts';
import type { Boat } from '../sim/boat.ts';
import { createEnvironment } from '../sim/environment.ts';
import { createRace, findBoat, resetRace, startRace, stepRace, type Race } from '../sim/race.ts';
import { createGameApi } from '../api/game.ts';
import { createAutopilot } from '../agents/autopilot.ts';
import { createReplayer, type Replayer } from './replay.ts';
import type { SavedRun } from './catalog.ts';

export const GHOST_PREFIX = 'ghost:';
export const isGhost = (boat: Boat) => boat.id.startsWith(GHOST_PREFIX);

interface Ghost {
  /** What the live race shows: a copy of the private boat, under its own id. */
  shown: Boat;
  race: Race;
  boat: Boat;
  replay: Replayer;
  autopilots: (() => void)[];
  endStep: number;
  steps: number;
}

export interface Ghosts {
  readonly boats: Boat[];
  step(): void;
  reset(): void;
}

export function createGhosts(world: World, runs: SavedRun[]): Ghosts {
  const names = new Map<string, number>();
  const ghosts: Ghost[] = [];
  for (const { file, run } of runs) {
    try {
      const race = createRace(world, createEnvironment(world, run.environment), run.fleet);
      const api = createGameApi(race);
      const boat = findBoat(race, run.boatId);
      // Same name twice (e.g. several runs by one model)? Number them.
      const n = (names.get(run.name) ?? 0) + 1;
      names.set(run.name, n);
      const g: Ghost = {
        shown: { ...boat },
        race, boat,
        replay: createReplayer(race, run),
        autopilots: run.fleet.filter(f => f.controller === 'autopilot').map(f => createAutopilot(api, f.id)),
        endStep: run.result.endStep,
        steps: 0,
      };
      startRace(race);
      ghosts.push(g);
      sync(g, n > 1 ? `${run.name} ${n}` : run.name, file);
    } catch (e) {
      console.warn(`Skipping run ${file}:`, e);
    }
  }

  function sync(g: Ghost, name = g.shown.name, file?: string): void {
    const id = file ? GHOST_PREFIX + file : g.shown.id;
    Object.assign(g.shown, g.boat, { id, name });
  }

  return {
    boats: ghosts.map(g => g.shown),
    step() {
      for (const g of ghosts) {
        // The run is over once it reaches the step it ended on: freeze there.
        if (g.steps >= g.endStep || g.boat.wrecked) continue;
        g.replay.update();
        for (const pilot of g.autopilots) pilot();
        stepRace(g.race);
        g.steps++;
        sync(g);
      }
    },
    reset() {
      for (const g of ghosts) {
        resetRace(g.race);
        startRace(g.race);
        g.steps = 0;
        sync(g);
      }
    },
  };
}
