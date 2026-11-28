// Arrow keys sail the player's boat, through the same game API as everyone:
//   ←/→  rudder to port / starboard (springs back to centre when released)
//   ↑/↓  sheet in / ease the sail
// Holding a key moves the control steadily; call update(dt) every frame.

import type { GameApi } from '../api/game.ts';

const RUDDER_DEG_PER_S = 60;
/** How fast the rudder recentres after you let go. 0 = it stays put. */
const RUDDER_RETURN_DEG_PER_S: number = 45;
const TRIM_PER_S = 0.5;

export function attachKeyboard(api: GameApi, boatId: string): { update(dt: number): void } {
  const held = new Set<string>();
  let recentring = false;

  window.addEventListener('keydown', e => {
    if (!e.key.startsWith('Arrow') || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault(); // don't scroll the page
    held.add(e.key);
  });
  window.addEventListener('keyup', e => {
    held.delete(e.key);
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') recentring = true;
  });
  window.addEventListener('blur', () => held.clear()); // no stuck keys after alt-tab

  return {
    update(dt) {
      if (held.size === 0 && !recentring) return;
      const { rudderDeg, trim } = api.observe(boatId);

      const steer = (held.has('ArrowRight') ? 1 : 0) - (held.has('ArrowLeft') ? 1 : 0);
      if (steer) {
        recentring = false;
        api.setRudder(boatId, rudderDeg + steer * RUDDER_DEG_PER_S * dt);
      } else if (recentring) {
        const step = RUDDER_RETURN_DEG_PER_S * dt;
        const next = Math.abs(rudderDeg) <= step ? 0 : rudderDeg - Math.sign(rudderDeg) * step;
        api.setRudder(boatId, next);
        if (next === 0 || RUDDER_RETURN_DEG_PER_S === 0) recentring = false;
      }

      const sheet = (held.has('ArrowUp') ? 1 : 0) - (held.has('ArrowDown') ? 1 : 0);
      if (sheet) api.setTrim(boatId, trim + sheet * TRIM_PER_S * dt);
    },
  };
}
