// Loading the game's data files from disk (for scripts running in Node).

import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createWorld, type MapData, type World } from '../../src/sim/world.ts';
import type { EnvironmentConfig } from '../../src/sim/environment.ts';
import type { FleetEntry } from '../../src/sim/race.ts';
import type { RunFile } from '../../src/runs/session.ts';
import { findMap } from '../../src/maps.ts';

const root = new URL('../../', import.meta.url).pathname;

/** A map by id (see src/maps.ts), with a hash of its file so runs can be matched to it. */
export function loadMap(id: string): { id: string; world: World; hash: string; description: string } {
  const info = findMap(id);
  if (!info) throw new Error(`No map "${id}"`);
  const text = readFileSync(join(root, `maps/${id}.json`), 'utf8');
  return {
    id,
    world: createWorld(JSON.parse(text) as MapData),
    hash: createHash('sha256').update(text).digest('hex').slice(0, 16),
    description: info.description,
  };
}

/** config/sim.json, split into the weather settings and the fleet. */
export function loadConfig(): { environment: EnvironmentConfig; fleet: FleetEntry[] } {
  const { fleet, ...environment } = JSON.parse(readFileSync(join(root, 'config/sim.json'), 'utf8'));
  return { environment, fleet };
}

export const runsDir = process.env.SAIL_RUNS_DIR ?? join(root, 'runs');

export function saveRun(run: RunFile): string {
  if (!existsSync(runsDir)) mkdirSync(runsDir, { recursive: true });
  const slug = run.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'run';
  const map = run.map.id ? `${run.map.id}-` : '';
  const path = join(runsDir, `${map}${slug}-${run.createdAt.replace(/[:.]/g, '-')}.json`);
  writeFileSync(path, JSON.stringify(run, null, 2) + '\n');
  return path;
}

export function loadRuns(): { path: string; run: RunFile }[] {
  if (!existsSync(runsDir)) return [];
  return readdirSync(runsDir).filter(f => f.endsWith('.json')).sort().map(f => ({
    path: join(runsDir, f),
    run: JSON.parse(readFileSync(join(runsDir, f), 'utf8')) as RunFile,
  }));
}
