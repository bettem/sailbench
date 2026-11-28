// Floating toolbar at the bottom centre of the screen.
//
// The toolbar is made of sections (groups of related controls, separated by
// a divider). To add a control, add a button or readout to a section below,
// or add a new section to SECTIONS.

import type { Camera } from '../render/camera.ts';
import type { Overlays } from '../render/renderer.ts';
import type { Bounds } from '../sim/world.ts';

/** A value that's either fixed, or worked out fresh every frame. */
type Live<T> = T | (() => T);
const read = <T,>(v: Live<T>): T => (typeof v === 'function' ? (v as () => T)() : v);

interface ToolbarButton {
  kind?: 'button';
  /** Read aloud by screen readers and shown as the hover tooltip. */
  label: Live<string>;
  /** Font Awesome icon class, e.g. 'fa-plus'. */
  icon?: Live<string>;
  /** Short text shown instead of an icon, e.g. "2x". */
  text?: Live<string>;
  onClick: () => void;
  /** Return false to grey the button out. Checked every frame. */
  enabled?: () => boolean;
  /** For on/off buttons: whether it's on. Checked every frame. */
  pressed?: () => boolean;
}

/** Text that isn't clickable, e.g. the race timer. */
interface ToolbarReadout {
  kind: 'readout';
  label: string;
  text: () => string;
  /** Optional styling hook, set as data-state on the element. */
  state?: () => string;
}

/** A drop-down list, e.g. the map. */
interface ToolbarSelect {
  kind: 'select';
  label: string;
  /** Font Awesome icon shown before the list. */
  icon: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}

interface ToolbarSection {
  label: string;
  items: (ToolbarButton | ToolbarReadout | ToolbarSelect)[];
}

/** What the toolbar needs from the game. */
export interface ToolbarGame {
  reset(): void;
  /** Start, or pause/resume. */
  playPause(): void;
  running(): boolean;
  /** The player's race time, ready to show, e.g. "01:23.4". */
  timer(): string;
  /** 'ready' | 'running' | 'paused' | 'finished' | 'wrecked', for styling the timer. */
  state(): string;
  /** Whether your own boat is in the race, and a switch for it (starts a new game). */
  player(): boolean;
  togglePlayer(): void;
  /** How fast the race runs, e.g. "1.5x"; cycleSpeed() steps to the next speed. */
  speed(): string;
  cycleSpeed(): void;
  /** The maps to choose from, and the one in use. Choosing another starts a new game there. */
  maps: { id: string; name: string }[];
  mapId: string;
  chooseMap(id: string): void;
}

const ZOOM_STEP = 1.5;

export function createToolbar(
  camera: Camera, home: Bounds, overlays: Overlays, game: ToolbarGame,
): { update(): void } {
  const SECTIONS: ToolbarSection[] = [
    {
      label: 'Map',
      items: [{
        kind: 'select', label: 'Map', icon: 'fa-map',
        options: game.maps.map(m => ({ value: m.id, label: m.name })),
        value: game.mapId,
        onChange: id => game.chooseMap(id),
      }],
    },
    {
      label: 'Race',
      items: [
        {
          label: () => (game.running() ? 'Pause' : 'Play'),
          icon: () => (game.running() ? 'fa-pause' : 'fa-play'),
          onClick: () => game.playPause(),
        },
        { kind: 'readout', label: 'Race time', text: game.timer, state: game.state },
        { label: () => `Race speed ${game.speed()} (click to change)`, text: game.speed, onClick: () => game.cycleSpeed() },
        { label: 'Reset game', icon: 'fa-rotate-left', onClick: () => game.reset() },
        { label: 'Sail your own boat (starts a new game)', icon: 'fa-person', onClick: () => game.togglePlayer(), pressed: game.player },
      ],
    },
    {
      label: 'Zoom',
      items: [
        { label: 'Zoom in', icon: 'fa-plus', onClick: () => camera.zoomBy(ZOOM_STEP), enabled: () => camera.canZoomIn() },
        { label: 'Zoom out', icon: 'fa-minus', onClick: () => camera.zoomBy(1 / ZOOM_STEP), enabled: () => camera.canZoomOut() },
        { label: 'Reset view', icon: 'fa-crosshairs', onClick: () => camera.animateTo(camera.fitView(home), 450) },
      ],
    },
    {
      label: 'Overlays',
      items: [
        { label: 'Wind', icon: 'fa-wind', onClick: () => { overlays.wind = !overlays.wind; }, pressed: () => overlays.wind },
        { label: 'Current', icon: 'fa-water', onClick: () => { overlays.current = !overlays.current; }, pressed: () => overlays.current },
        { label: 'Satellite imagery', icon: 'fa-satellite', onClick: () => { overlays.imagery = !overlays.imagery; }, pressed: () => overlays.imagery },
      ],
    },
  ];

  const bar = document.createElement('div');
  bar.className = 'toolbar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Map controls');

  const updaters: (() => void)[] = [];

  for (const section of SECTIONS) {
    const group = document.createElement('div');
    group.className = 'toolbar-section';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', section.label);

    for (const b of section.items) {
      if (b.kind === 'select') {
        const wrap = document.createElement('label');
        wrap.className = 'toolbar-select';
        const icon = document.createElement('i');
        icon.className = `fa-solid ${b.icon}`;
        icon.setAttribute('aria-hidden', 'true');
        const select = document.createElement('select');
        select.setAttribute('aria-label', b.label);
        for (const o of b.options) select.add(new Option(o.label, o.value, false, o.value === b.value));
        select.addEventListener('change', () => b.onChange(select.value));
        wrap.append(icon, select);
        group.append(wrap);
        continue;
      }
      if (b.kind === 'readout') {
        const out = document.createElement('output');
        out.className = 'toolbar-readout';
        out.setAttribute('aria-label', b.label);
        group.append(out);
        updaters.push(() => {
          const text = b.text();
          if (out.textContent !== text) out.textContent = text;
          const state = b.state?.() ?? '';
          if (out.dataset.state !== state) out.dataset.state = state;
        });
        continue;
      }

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'toolbar-button';
      const icon = document.createElement(b.text ? 'span' : 'i');
      icon.setAttribute('aria-hidden', 'true');
      if (b.text) button.classList.add('is-text');
      button.append(icon);
      button.addEventListener('click', b.onClick);
      group.append(button);
      // Label and icon can change (e.g. play ↔ pause), so keep them in sync.
      const sync = () => {
        const label = read(b.label);
        if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
        if (b.text !== undefined) {
          const text = read(b.text);
          if (icon.textContent !== text) icon.textContent = text;
        } else {
          const cls = `fa-solid ${read(b.icon ?? '')}`;
          if (icon.className !== cls) icon.className = cls;
        }
      };
      sync();
      if ([b.label, b.icon, b.text].some(v => typeof v === 'function')) updaters.push(sync);

      if (b.enabled) {
        const enabled = b.enabled;
        updaters.push(() => {
          const on = enabled();
          if (button.disabled === on) button.disabled = !on;
        });
      }
      if (b.pressed) {
        const pressed = b.pressed;
        updaters.push(() => {
          const on = String(pressed());
          if (button.getAttribute('aria-pressed') !== on) button.setAttribute('aria-pressed', on);
        });
      }
    }
    bar.append(group);
  }

  document.body.append(bar);

  return {
    /** Refresh buttons and readouts; call once per frame. */
    update() {
      for (const u of updaters) u();
    },
  };
}
