import { describe, it, expect } from 'vitest';
import { MAPS, findMap, mapIdOf } from '../src/maps.ts';
import { createWorld } from '../src/sim/world.ts';
import { createEnvironment } from '../src/sim/environment.ts';
import { insidePolygon } from '../src/sim/course.ts';
import { createRace, startRace, stepRace } from '../src/sim/race.ts';
import { createGameApi } from '../src/api/game.ts';
import { createAutopilot } from '../src/agents/autopilot.ts';
import { TEST_CONFIG } from './testConfig.ts';

describe('maps', () => {
  for (const m of MAPS) {
    describe(m.id, () => {
      const world = createWorld(m.data);
      const env = createEnvironment(world, TEST_CONFIG);

      it('has every buoy on open water, inside the race area', () => {
        expect(world.course.length).toBeGreaterThanOrEqual(3);
        for (const f of world.course) {
          for (const p of f.points) {
            expect(env.isLand(p[0], p[1]), `${f.name} on land`).toBe(false);
            expect(insidePolygon(p, world.racecourse!), `${f.name} outside the race area`).toBe(true);
          }
        }
      });

      it('can be sailed: Greg gets round the course alone', () => {
        const fleet = [{ id: 'you', name: 'You', controller: 'keyboard' as const }, { id: 'greg', name: 'Greg', controller: 'autopilot' as const }];
        const race = createRace(world, env, fleet);
        race.boats.splice(0, 1);
        const greg = createAutopilot(createGameApi(race), 'greg');
        startRace(race);
        const b = race.boats[0];
        while (race.time < 1200 && !b.finished && !b.wrecked) { greg(); stepRace(race); }
        expect(b.wrecked).toBeNull();
        expect(b.finished).toBe(true);
      }, 30_000);
    });
  }

  it('lets a venue override the weather settings', () => {
    const brisbane = createWorld(findMap('brisbane')!.data);
    const env = createEnvironment(brisbane, { ...TEST_CONFIG, current: { maxKn: 30, shoreDampingM: 400 } });
    expect(env.settings.current.shoreDampingM).toBe(60); // the river's own
    expect(env.settings.current.maxKn).toBe(2);
    expect(env.settings.wind).toEqual(createEnvironment(brisbane, TEST_CONFIG).settings.wind); // untouched
  });

  it("keeps islands as land inside Canberra's race area", () => {
    const canberra = createWorld(findMap('canberra')!.data);
    const env = createEnvironment(canberra, TEST_CONFIG);
    expect(insidePolygon([3260, 900], canberra.racecourse!)).toBe(true);
    expect(env.isLand(3260, 900)).toBe(true);   // Aspen Island
    expect(env.isLand(3600, 1300)).toBe(false); // open water by the start
  });

  it('matches old run files (map name only) to their map', () => {
    expect(mapIdOf({ map: { name: 'Fremantle (SailGP Perth)' } })).toBe('fremantle');
    expect(mapIdOf({ map: { id: 'brisbane', name: 'whatever' } })).toBe('brisbane');
    expect(mapIdOf({ map: { name: 'Atlantis' } })).toBeUndefined();
  });
});
