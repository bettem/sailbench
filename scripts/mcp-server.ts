// MCP server: lets an LLM sail a boat in a race against the computer boats,
// on any of the maps in src/maps.ts (list_maps; new_race takes the map id).
//
//   npm run mcp          (speaks MCP over stdio; see .mcp.json)
//
// Each race is saved to runs/ as a run file: the conditions plus every
// instruction the LLM gave, so it can be replayed exactly and compared with
// other LLMs' runs (npm run runs). LLMs race one at a time, in the same
// weather against the same computer boats, so results are directly comparable.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createSession, describe, MAX_ADVANCE_S, MAX_RACE_S, type Session } from '../src/runs/session.ts';
import type { FleetEntry } from '../src/sim/race.ts';
import { RUDDER_MAX_DEG } from '../src/sim/helm.ts';
import { compassPoint } from '../src/sim/world.ts';
import { MAPS, DEFAULT_MAP } from '../src/maps.ts';
import { loadConfig, loadMap, saveRun } from './lib/gameFiles.ts';

const MAP_IDS = MAPS.map(m => m.id) as [string, ...string[]];

const RULES = `You are helming an F50-style foiling catamaran in a race. There are several maps (venues): list_maps describes them, and new_race takes the map to race on (default "${DEFAULT_MAP}"). Each map has its own course, race area and base wind; results are only compared between races on the same map.

COORDINATES: metres, x = east, y = SOUTH (so north is -y). Angles are compass degrees, clockwise from north.

COURSE: pass each feature in order (new_race lists them for the map). You begin on the start line.
- Gates and the finish: sail BETWEEN the two buoys, in the direction of the course.
- A single mark: round its outside, leaving it on the side given in nextMark.rounding (port = on your left).
- nextMark.aim is a good point to sail for (just outside a mark on the correct side, or the middle of a line). bearingDeg/distanceM are to the aim.

WRECKS (your race ends): hitting land (including islands inside the race area), leaving the race area before finishing (boundaryAheadM is the distance to either, straight ahead), or touching another boat (centres within 10 m), including wrecks.
- Other boats will NOT keep clear of you; it is your job. Each entry in otherBoats has closestApproach: how near it comes in the next 20 s if both hold course. If that is under ~40 m, change course and advance in short steps until it is clear. Marks are where boats meet.

SAILING:
- You cannot sail within about 35 degrees of the wind (wind.fromDeg). To go upwind, sail about 45 degrees off the wind and tack (zig-zag).
- Fastest around 90-130 degrees off the wind; boat speed can be over twice the wind speed.
- wind.trueWindAngleDeg is the wind's angle off your bow (+ from starboard, - from port).
- Trim: 1 = sheeted in, 0 = eased out. Best trim is about 1 - (|trueWindAngleDeg| - 40) / 120, clamped to 0..1: 1 close-hauled, ~0.5 on a beam reach, 0 running downwind. Wrong trim costs speed.
- The wind shifts and gusts over time and place; there is water current too.
- Rudder: -${RUDDER_MAX_DEG} (port/left) to +${RUDDER_MAX_DEG} (starboard/right). Turns are faster at speed. Full rudder slows you.
- Easiest steering: set headingDeg and the boat holds that heading for you (setting rudderDeg cancels the hold).

TIME: the race clock only moves when you call advance. Advance up to ${MAX_ADVANCE_S} s at a time; it stops early when you pass a mark. The race starts on your first advance. Time limit ${MAX_RACE_S} s.

GOAL: finish as fast as possible (and ahead of Greg, the computer boat).

SERIES (several races, e.g. one per map): race them one after another, calling new_race with each map in turn. A race ends when you finish, are wrecked or retire; it is then saved and the advance/end_race reply has its result. A wreck only ends that race: note it and start the next one. results gives the scorecard of every race in this session.`;

let map = loadMap(DEFAULT_MAP);
let session: Session | null = null;
let savedPath: string | null = null;

/** One line of the session's scorecard. */
interface RaceResult {
  race: number;
  map: string;
  name: string;
  status: 'finished' | 'wrecked' | 'dnf';
  timeS: number | null;
  result: string;
  /** The other boats (Greg) when your race ended: their time if they had finished by then. */
  others: { name: string; status: string; timeS: number | null }[];
  runFile: string;
}
const scorecard: RaceResult[] = [];

const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });
const fail = (message: string) => ({ content: [{ type: 'text' as const, text: message }], isError: true });

function need(): Session {
  if (!session) throw new Error('No race yet: call new_race first');
  return session;
}

/** Save the run file once the race is over. */
function saveIfOver(): { map: string; runFile: string; result: string } | undefined {
  if (!session?.isOver()) return undefined;
  const run = session.toRunFile();
  if (!savedPath) {
    savedPath = saveRun(run);
    scorecard.push({
      race: scorecard.length + 1,
      map: map.id,
      name: run.name,
      status: run.result.status,
      timeS: run.result.timeS,
      result: describe(run.result),
      others: run.result.leaderboard.filter(e => e.id !== run.boatId).map(e => ({
        name: e.name, status: e.status, timeS: e.status === 'finished' ? e.marks.at(-1)?.timeS ?? null : null,
      })),
      runFile: savedPath,
    });
  }
  return { map: map.id, runFile: savedPath, result: describe(run.result) };
}

/** What to know about a map before racing on it. */
function venue(m: ReturnType<typeof loadMap>) {
  const w = m.world;
  return {
    id: m.id,
    name: w.name,
    description: m.description,
    baseWind: `${w.wind.speedKn} kn from ${w.wind.fromDeg} degrees (${compassPoint(w.wind.fromDeg)}), shifting and gusting`,
    course: w.course.map(f => f.name).join(' -> '),
  };
}

const server = new McpServer({ name: 'sail', version: '0.3.0' }, { instructions: RULES });

server.registerTool('list_maps', {
  title: 'List maps',
  description: 'The maps (venues) you can race on, with their course and base wind. Pass an id to new_race.',
  inputSchema: {},
}, async () => json(MAPS.map(m => venue(loadMap(m.id)))));

server.registerTool('new_race', {
  title: 'Start a new race',
  description: 'Set up a new race on a map, with you on the start line, and return the rules, the map, its course and your first observation. '
    + 'The clock does not start until your first advance. Any race in progress is abandoned (and saved as a DNF).',
  inputSchema: {
    name: z.string().min(1).max(80).describe('Who is racing, e.g. your model name. Used in the saved run file.'),
    map: z.enum(MAP_IDS).optional().describe(`Which map to race on (see list_maps). Default "${DEFAULT_MAP}".`),
  },
}, async ({ name, map: mapId }) => {
  if (session && !session.isOver()) { session.retire(); saveIfOver(); }
  const { environment, fleet: configFleet } = loadConfig();
  // The keyboard boat becomes the LLM's; everyone else races as configured.
  let boatId = configFleet.find(f => f.controller === 'keyboard')?.id ?? 'llm';
  const fleet: FleetEntry[] = configFleet.map(f => f.id === boatId ? { ...f, name, controller: 'external' } : f);
  if (!fleet.some(f => f.id === boatId)) { boatId = 'llm'; fleet.unshift({ id: boatId, name, controller: 'external' }); }
  map = loadMap(mapId ?? DEFAULT_MAP);
  session = createSession({ world: map.world, mapId: map.id, mapHash: map.hash, environment, fleet, boatId, name });
  savedPath = null;
  return json({ rules: RULES, map: venue(map), yourBoatId: boatId, course: session.api.course(), observation: session.observe() });
});

server.registerTool('observe', {
  title: 'Observe',
  description: 'Your boat\'s state now: position, heading, speed, rudder, trim, wind and current at the boat, the next mark, other boats, distance to the race boundary ahead, and the leaderboard.',
  inputSchema: {},
}, async () => {
  try { return json({ map: map.id, ...need().observe() }); } catch (e) { return fail((e as Error).message); }
});

server.registerTool('set_controls', {
  title: 'Set controls',
  description: 'Change any of: headingDeg (hold this compass heading; the rudder steers for it every step; null to stop), '
    + `rudderDeg (-${RUDDER_MAX_DEG}..${RUDDER_MAX_DEG}, steer by hand; cancels heading hold), trim (0 eased .. 1 sheeted in). `
    + 'Takes effect from the next instant of the race. Does not move time: call advance.',
  inputSchema: {
    headingDeg: z.number().nullable().optional(),
    rudderDeg: z.number().optional(),
    trim: z.number().optional(),
  },
}, async (c) => {
  try {
    const s = need();
    s.setControls(c);
    const o = s.observe();
    return json({ ok: true, headingDeg: o.headingDeg, holdingHeadingDeg: o.holdingHeadingDeg, rudderDeg: o.rudderDeg, trim: o.trim, time: o.time });
  } catch (e) { return fail((e as Error).message); }
});

server.registerTool('advance', {
  title: 'Advance time',
  description: `Run the race forward by up to ${MAX_ADVANCE_S} seconds with your current controls. Stops early when you pass a mark `
    + '(unless stopAtMarks is false) or the race ends. Returns what happened and your new observation. '
    + 'When the race ends the run is saved and its file path returned.',
  inputSchema: {
    seconds: z.number().positive().max(MAX_ADVANCE_S),
    stopAtMarks: z.boolean().optional(),
  },
}, async ({ seconds, stopAtMarks }) => {
  try {
    const r = need().advance(seconds, stopAtMarks ?? true);
    return json({ ...r, saved: saveIfOver() });
  } catch (e) { return fail((e as Error).message); }
});

server.registerTool('results', {
  title: 'Results',
  description: 'Scorecard of every race sailed since this server started, in order: map, finished/wrecked/dnf, time, how the other boats were doing, and the saved run file.',
  inputSchema: {},
}, async () => json(scorecard.length ? scorecard : { message: 'No races finished yet.' }));

server.registerTool('end_race', {
  title: 'Give up',
  description: 'Retire from the race. It is saved as did-not-finish.',
  inputSchema: {},
}, async () => {
  try {
    const s = need();
    if (!s.isOver()) s.retire();
    return json({ saved: saveIfOver() });
  } catch (e) { return fail((e as Error).message); }
});

await server.connect(new StdioServerTransport());
console.error('sail MCP server ready (stdio)');
