import '@fortawesome/fontawesome-free/css/fontawesome.min.css';
import '@fortawesome/fontawesome-free/css/solid.min.css';
import simConfig from '../config/sim.json';
import { createWorld, courseBounds } from './sim/world.ts';
import { createEnvironment } from './sim/environment.ts';
import { createRace, resetRace, stepRace, STEP_S, type FleetEntry } from './sim/race.ts';
import type { Boat } from './sim/boat.ts';
import { createGameApi } from './api/game.ts';
import { createAutopilot } from './agents/autopilot.ts';
import { setupCanvas } from './render/canvas.ts';
import { Camera } from './render/camera.ts';
import { createRenderer, type Overlays } from './render/renderer.ts';
import { attachHelmInput } from './input/helmInput.ts';
import { attachKeyboard } from './input/keyboard.ts';
import { attachPanZoom } from './input/panZoom.ts';
import { createToolbar } from './ui/toolbar.ts';
import { createLeaderboard } from './ui/leaderboard.ts';
import { formatRaceTime } from './ui/format.ts';
import { savedRuns } from './runs/catalog.ts';
import { MAPS, DEFAULT_MAP, findMap, mapIdOf } from './maps.ts';
import { createImagery } from './render/imagery.ts';
import { createGhosts } from './runs/ghosts.ts';

// --- Map ---
// Chosen in the toolbar; the page address (?map=brisbane) says which, and
// the browser remembers the last one. Changing it reloads into a new game.
const MAP_KEY = 'sail.map';
function chosenMapId(): string {
  const fromUrl = new URLSearchParams(location.search).get('map');
  if (fromUrl && findMap(fromUrl)) return fromUrl;
  try {
    const saved = localStorage.getItem(MAP_KEY);
    if (saved && findMap(saved)) return saved;
  } catch { /* storage blocked: use the default */ }
  return DEFAULT_MAP;
}
const mapId = chosenMapId();
const mapInfo = findMap(mapId)!;
const mapData = mapInfo.data;
function chooseMap(id: string): void {
  try { localStorage.setItem(MAP_KEY, id); } catch { /* fine: the address still says */ }
  const url = new URL(location.href);
  url.searchParams.set('map', id);
  location.assign(url); // a fresh game on the new map
}

// --- Player ---
// Your own boat is off by default: the race is Greg and the ghosts. The
// toolbar's person button adds it (?player=1); like the map, changing it
// reloads into a new game, since it changes who is on the start line.
const PLAYER_KEY = 'sail.player';
function playerEnabled(): boolean {
  const fromUrl = new URLSearchParams(location.search).get('player');
  if (fromUrl === '1' || fromUrl === '0') return fromUrl === '1';
  try { return localStorage.getItem(PLAYER_KEY) === '1'; } catch { return false; }
}
const withPlayer = playerEnabled();
function togglePlayer(): void {
  try { localStorage.setItem(PLAYER_KEY, withPlayer ? '0' : '1'); } catch { /* fine: the address still says */ }
  const url = new URL(location.href);
  url.searchParams.set('player', withPlayer ? '0' : '1');
  location.assign(url);
}

// --- Simulation ---
const world = createWorld(mapData);
const environment = createEnvironment(world, simConfig); // wind and current, from the seed
const fleet = (simConfig.fleet as FleetEntry[]).filter(f => withPlayer || f.controller !== 'keyboard');
const race = createRace(world, environment, fleet);
const api = createGameApi(race); // the one way anything (keyboard, HUD, bots, LLMs) sails a boat

// The boat on this screen: the first keyboard-controlled one (none unless the player is on).
const playerId = api.listBoats().find(b => b.controller === 'keyboard')?.id ?? null;
const player = race.boats.find(b => b.id === playerId) ?? null;

// Computer-sailed boats.
const autopilots = api.listBoats()
  .filter(b => b.controller === 'autopilot')
  .map(b => createAutopilot(api, b.id));

// Every saved LLM run on this map (runs/*.json) sails alongside as a ghost:
// shown, timed on the leaderboard, but it can't touch anyone.
const ghosts = createGhosts(world, savedRuns.filter(r => mapIdOf(r.run) === mapId));

// --- Screen ---
let last = performance.now();
let pending = 0; // sim time owed, seconds (see the game loop)
/** Race speeds the toolbar cycles through: sim seconds per real second. */
const SPEEDS = [1, 1.5, 2, 3, 5, 10];
let speed = 1;

const canvas = document.getElementById('game');
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('No canvas found in page');
}
const ctx = setupCanvas(canvas);

// Start looking at the course, and never let it leave the screen entirely.
const home = courseBounds(world);
const camera = new Camera();
camera.lock = home;
camera.fit(home);
window.addEventListener('resize', () => camera.clamp());

const overlays: Overlays = { wind: false, current: false, imagery: true };
const imagery = createImagery(mapInfo.geo); // satellite imagery on the land
const render = createRenderer(ctx, camera);
if (playerId) attachHelmInput(canvas, api.controls(playerId)); // before pan/zoom, so the HUD gets presses first
attachPanZoom(canvas, camera);
const keyboard = playerId ? attachKeyboard(api, playerId) : null;
// The race waits on the start line until you press play. The timer shows
// your race time, and stops when you finish (or are wrecked).
const raceState = () =>
  player?.finished ? 'finished' : player?.wrecked ? 'wrecked'
  : race.running ? 'running' : race.time > 0 ? 'paused' : 'ready';
const toolbar = createToolbar(camera, home, overlays, {
  reset() {
    resetRace(race); // back to waiting on the start line
    ghosts.reset();
    pending = 0;
    camera.animateTo(camera.fitView(home), 450);
  },
  playPause() {
    if (race.running) api.pause();
    else api.start();
  },
  running: () => race.running,
  timer: () => formatRaceTime(player?.endTime ?? race.time),
  player: () => withPlayer,
  togglePlayer,
  state: raceState,
  speed: () => `${speed}x`,
  cycleSpeed() { speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; },
  maps: MAPS.map(m => ({ id: m.id, name: m.data.name ?? m.id })),
  mapId,
  chooseMap,
});
const leaderboard = createLeaderboard(race, playerId, ghosts.boats);

// Credits for the map data and the satellite imagery (shown while it's on).
const credit = document.createElement('div');
credit.className = 'attribution';
document.body.append(credit);
const creditText = () => [
  mapData.attribution ? `Map data ${mapData.attribution}` : '',
  overlays.imagery ? imagery.credit : '',
].filter(Boolean).join(' · ');

// Banner at the top: how to start, or why you were wrecked.
const banner = document.createElement('div');
banner.className = 'banner';
banner.setAttribute('role', 'status');
banner.hidden = true;
document.body.append(banner);
const wreckMessage = (player: Boat): string => {
  if (player.wrecked === 'collision') {
    const other = race.boats.find(b => b.id === player.collidedWith);
    return `Boom! You collided with ${other?.name ?? 'another boat'}.`;
  }
  return player.wrecked === 'aground' ? 'Shipwrecked: you ran aground.' : 'Shipwrecked: you left the race area.';
};
function updateBanner(): void {
  const state = raceState();
  const text = player?.wrecked ? `${wreckMessage(player)} Press reset to race again.`
    : state === 'ready' ? 'Press play to start the race.'
    : player && state === 'finished' ? `Finished in ${formatRaceTime(player.endTime!)}!`
    : '';
  if (banner.textContent !== text) banner.textContent = text;
  const tone = player?.wrecked ? 'alert' : 'info';
  if (banner.dataset.tone !== tone) banner.dataset.tone = tone;
  banner.hidden = !text;
}

// --- Game loop ---
// The sim runs in fixed steps, however fast the screen refreshes.

function frame(now: number): void {
  const dt = Math.min(0.25, (now - last) / 1000); // don't try to catch up after a stall
  last = now;
  keyboard?.update(dt);
  // Paused or waiting: no time passes (and none is banked to replay later).
  // Faster race speeds just run more fixed steps per frame, so the race is the same.
  pending = race.running ? pending + dt * speed : 0;
  for (; pending >= STEP_S; pending -= STEP_S) {
    for (const update of autopilots) update();
    stepRace(race);
    ghosts.step(); // same clock as the race
  }

  camera.step(now);
  render({ world, environment, race, player, imagery, ghosts: ghosts.boats, overlays });
  toolbar.update();
  const c = creditText();
  if (credit.textContent !== c) credit.textContent = c;
  leaderboard.update();
  updateBanner();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
