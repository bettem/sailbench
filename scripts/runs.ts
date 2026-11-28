// Ranks the saved LLM races in runs/:
//
//   npm run runs
//
// Every run file is replayed from its instructions first, so a result only
// counts if the race really plays out that way. Runs are grouped by their
// conditions (map, weather settings and seed, fleet): only races sailed in
// identical conditions are compared.

import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { replayRun, describe, type RunFile } from '../src/runs/session.ts';
import { createEnvironment } from '../src/sim/environment.ts';
import { createRace, startRace, stepRace, STEP_S } from '../src/sim/race.ts';
import { createGameApi } from '../src/api/game.ts';
import { createAutopilot } from '../src/agents/autopilot.ts';
import { formatRaceTime } from '../src/ui/format.ts';
import { loadMap, loadRuns, runsDir } from './lib/gameFiles.ts';
import { mapIdOf } from '../src/maps.ts';
import type { World } from '../src/sim/world.ts';

const runs = loadRuns();
if (runs.length === 0) {
  console.log(`No runs in ${runsDir} yet. Race one through the MCP server (npm run mcp).`);
  process.exit(0);
}

/** Runs are comparable when everything but the racer's name matches. */
const conditionsKey = (r: RunFile) => createHash('sha256').update(JSON.stringify({
  map: r.map.hash, environment: r.environment,
  fleet: r.fleet.map(f => f.id === r.boatId ? { id: f.id } : f),
})).digest('hex').slice(0, 8);

const groups = new Map<string, { run: RunFile; file: string; verified: boolean; problems: string[]; world: World | null }[]>();
for (const { path, run } of runs) {
  const id = mapIdOf(run);
  if (!id) {
    console.log(`\n${basename(path)}: map "${run.map.name}" isn't one of the maps any more; skipped.`);
    continue;
  }
  const { world, hash: mapHash } = loadMap(id);
  const replay = replayRun(run, world, mapHash);
  const key = conditionsKey(run);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key)!.push({ run, file: basename(path), verified: replay.matches && replay.problems.length === 0, problems: replay.problems, world });
}

const rank = (r: RunFile) => r.result.status === 'finished' ? r.result.timeS! : Infinity;
for (const [key, entries] of groups) {
  const c = entries[0].run;
  console.log(`\nConditions ${key}: ${c.map.name}, seed ${c.environment.seed}, fleet ${c.fleet.map(f => f.id === c.boatId ? 'LLM' : f.name).join(' + ')}`);
  // The computer boats' times sailing alone in these conditions: the target.
  for (const o of soloTimes(c, entries[0].world!)) console.log(`  (${o.name} ${o.time} sailing alone)`);
  entries.sort((a, b) => (b.verified ? 1 : 0) - (a.verified ? 1 : 0) || rank(a.run) - rank(b.run));
  entries.forEach((e, i) => {
    const r = e.run.result;
    const time = r.status === 'finished' ? formatRaceTime(r.timeS!) : r.status.toUpperCase();
    const place = e.verified ? String(i + 1).padStart(2) : ' ✗';
    console.log(`  ${place}. ${e.run.name.padEnd(24)} ${time.padStart(9)}  ${String(e.run.instructions.length).padStart(4)} instructions  ${e.file}`);
    if (!e.verified) console.log(`      not counted: ${e.problems.join('; ')}`);
    else if (r.status !== 'finished') console.log(`      ${describe(r)}`);
  });
}

/** Race only the computer boats (without the LLM) and report their results. */
function soloTimes(run: RunFile, world: World): { name: string; time: string }[] {
  const fleet = run.fleet.filter(f => f.controller === 'autopilot');
  if (fleet.length === 0) return [];
  // Same start positions as in the run, then take the LLM's boat away.
  const race = createRace(world, createEnvironment(world, run.environment), run.fleet);
  race.boats.splice(race.boats.findIndex(b => b.id === run.boatId), 1);
  const api = createGameApi(race);
  const pilots = fleet.map(f => createAutopilot(api, f.id));
  startRace(race);
  for (let i = 0; i < 1200 / STEP_S && race.boats.some(b => !b.finished && !b.wrecked); i++) { pilots.forEach(p => p()); stepRace(race); }
  return race.boats.map(b => ({ name: b.name, time: b.finished ? formatRaceTime(b.endTime!) : b.wrecked ? `wrecked (${b.wrecked})` : 'DNF' }));
}
