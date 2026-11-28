// Live leaderboard, bottom right: every boat in race order, with a traffic
// light for each mark after the start:
//   green  passed (with the race time it was passed)
//   amber  the mark the boat is sailing for now
//   red    still to come (bright red on a wrecked boat's unreached marks)
// Positions update as the boats sail. Ghosts (saved runs) are listed in
// italics, ranked with everyone else.

import type { Race } from '../sim/race.ts';
import type { Boat } from '../sim/boat.ts';
import { standings } from '../sim/race.ts';
import { formatRaceTime } from './format.ts';

/** Column headings: the feature name without "gate", e.g. "Leeward gate" → "Leeward". */
const shortName = (name: string) => name.replace(/\s*gate$/i, '') || name;

export function createLeaderboard(race: Race, playerId: string | null, ghosts: Boat[] = []): { update(): void } {
  const everyone = () => [...race.boats, ...ghosts];
  const first = race.world.course.findIndex(f => f.kind === 'start') + 1;
  const marks = race.world.course.slice(first).map((f, k) => ({ index: first + k, name: shortName(f.name) }));

  const panel = document.createElement('section');
  panel.className = 'leaderboard';
  panel.setAttribute('aria-label', 'Leaderboard');
  const scroller = document.createElement('div');
  scroller.className = 'leaderboard-scroll';
  const table = document.createElement('table');
  const head = table.createTHead().insertRow();
  for (const text of ['', 'Boat', ...marks.map(m => m.name)]) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = text;
    head.append(th);
  }
  const body = table.createTBody();
  scroller.append(table);
  panel.append(scroller);
  document.body.append(panel);

  // One row per boat, built once; update() changes only what's different.
  const rows = new Map(everyone().map(boat => {
    const tr = document.createElement('tr');
    if (boat.id === playerId) tr.classList.add('is-player');
    if (ghosts.includes(boat)) tr.classList.add('is-ghost');
    const place = tr.insertCell();
    place.className = 'place';
    const name = tr.insertCell();
    name.className = 'name';
    name.textContent = boat.name;
    if (ghosts.includes(boat)) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = 'ghost';
      name.append(' ', tag);
    }
    const lights = marks.map(() => {
      const td = tr.insertCell();
      td.className = 'split';
      const dot = document.createElement('span');
      dot.className = 'light';
      dot.setAttribute('aria-hidden', 'true');
      const time = document.createElement('span');
      time.className = 'time';
      td.append(dot, time);
      return { td, time };
    });
    return [boat.id, { tr, place, lights }];
  }));

  const set = (el: HTMLElement, text: string) => { if (el.textContent !== text) el.textContent = text; };

  return {
    /** Call once per frame. */
    update() {
      standings(race, everyone()).forEach((boat, i) => {
        const row = rows.get(boat.id)!;
        if (body.rows[i] !== row.tr) body.insertBefore(row.tr, body.rows[i] ?? null); // reorder
        set(row.place, String(i + 1));
        row.tr.classList.toggle('is-wrecked', !!boat.wrecked);

        marks.forEach((m, k) => {
          const { td, time } = row.lights[k];
          const t = boat.markTimes[m.index];
          const state = t !== null && t !== undefined ? 'passed'
            : boat.wrecked ? 'wrecked'
            : m.index === boat.nextFeature ? 'next'
            : 'todo';
          if (td.dataset.state !== state) td.dataset.state = state;
          set(time, state === 'passed' ? formatRaceTime(t!) : state === 'wrecked' && m.index === boat.nextFeature ? 'Wreck' : '–');
          const label = `${m.name}: ${state === 'passed' ? formatRaceTime(t!) : state === 'next' ? 'next' : state === 'wrecked' ? 'not reached (wrecked)' : 'to come'}`;
          if (td.getAttribute('aria-label') !== label) td.setAttribute('aria-label', label);
        });
      });
    },
  };
}
