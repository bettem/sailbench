import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { TEST_CONFIG } from './testConfig.ts';
import { createWorld, type MapData } from '../src/sim/world.ts';
import { createEnvironment, fromBearing, toBearing } from '../src/sim/environment.ts';
import { createRandom, createNoise3D } from '../src/sim/random.ts';

const mapData: MapData = JSON.parse(readFileSync(new URL('../maps/fremantle.json', import.meta.url), 'utf8'));
const world = createWorld(mapData);
const config = TEST_CONFIG;

// A spread of points across the map.
const points: [number, number][] = [];
for (let i = 0; i <= 20; i++) for (let j = 0; j <= 20; j++) points.push([world.width * i / 20, world.height * j / 20]);

describe('random', () => {
  it('repeats exactly for the same seed', () => {
    const a = createRandom(42), b = createRandom(42), c = createRandom(43);
    const seqA = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(seqA);
    expect([c(), c(), c()]).not.toEqual(seqA);
    expect(seqA.every(v => v >= 0 && v < 1)).toBe(true);
  });

  it('makes smooth noise within -1..1', () => {
    const noise = createNoise3D(createRandom('x'));
    for (const [x, y] of points) {
      const v = noise(x / 1000, y / 1000, 0.3);
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
      expect(Math.abs(noise(x / 1000 + 0.001, y / 1000, 0.3) - v)).toBeLessThan(0.02);
      expect(Math.abs(noise(x / 1000, y / 1000, 0.301) - v)).toBeLessThan(0.02);
    }
  });
});

describe('createEnvironment', () => {
  const env = createEnvironment(world, config);

  it('gives the same wind and current for the same seed', () => {
    const again = createEnvironment(world, config);
    const other = createEnvironment(world, { ...config, seed: 'something else' });
    let differs = false;
    for (const [x, y] of points) {
      expect(again.windAt(x, y, 0)).toEqual(env.windAt(x, y, 0));
      expect(again.currentAt(x, y, 0)).toEqual(env.currentAt(x, y, 0));
      if (other.windAt(x, y, 0).fromDeg !== env.windAt(x, y, 0).fromDeg) differs = true;
    }
    expect(differs).toBe(true);
  });

  it('keeps wind within the configured variation of the base wind', () => {
    const { directionVariationDeg, speedVariation } = config.wind;
    let min = Infinity, max = -Infinity;
    for (const [x, y] of points) {
      const w = env.windAt(x, y, 0);
      const off = ((w.fromDeg - world.wind.fromDeg + 540) % 360) - 180;
      expect(Math.abs(off)).toBeLessThanOrEqual(directionVariationDeg + 1e-9);
      expect(w.speedKn).toBeGreaterThanOrEqual(world.wind.speedKn * (1 - speedVariation) - 1e-9);
      expect(w.speedKn).toBeLessThanOrEqual(world.wind.speedKn * (1 + speedVariation) + 1e-9);
      min = Math.min(min, w.speedKn); max = Math.max(max, w.speedKn);
    }
    expect(max - min).toBeGreaterThan(1); // it actually varies
  });

  it('wind vector points downwind', () => {
    const [x, y] = points[100];
    const w = env.windAt(x, y, 0), v = env.windVectorAt(x, y, 0);
    expect(toBearing(v)).toBeCloseTo((w.fromDeg + 180) % 360, 6);
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(w.speedKn, 6);
  });

  it('keeps current under the cap and stops it on land', () => {
    let strongest = 0;
    for (const [x, y] of points) strongest = Math.max(strongest, env.currentAt(x, y, 0).driftKn);
    expect(strongest).toBeLessThanOrEqual(config.current.maxKn + 1e-9);
    expect(strongest).toBeGreaterThan(config.current.maxKn * 0.5);
    // A point well inland, near the east edge of the map.
    expect(env.currentAt(world.width - 200, world.height / 2, 0).driftKn).toBe(0);
  });

  it('changes over time, smoothly', () => {
    const [x, y] = points[200];
    const windShift = (dt: number) => Math.abs(((env.windAt(x, y, dt).fromDeg - env.windAt(x, y, 0).fromDeg + 540) % 360) - 180);
    // A second barely changes anything; a few minutes changes a lot somewhere.
    expect(windShift(1)).toBeLessThan(1);
    let biggest = 0;
    for (const [px, py] of points) {
      const a = env.windAt(px, py, 0), b = env.windAt(px, py, 300);
      biggest = Math.max(biggest, Math.abs(((b.fromDeg - a.fromDeg + 540) % 360) - 180));
    }
    expect(biggest).toBeGreaterThan(5);

    let currentChange = 0;
    for (const [px, py] of points) {
      const a = env.currentVectorAt(px, py, 0), b = env.currentVectorAt(px, py, 1200);
      currentChange = Math.max(currentChange, Math.hypot(a.x - b.x, a.y - b.y));
    }
    expect(currentChange).toBeGreaterThan(0.3);
  });

  it('keeps the current under the cap and off the land at any time', () => {
    for (const t of [60, 777, 3600]) {
      for (const [x, y] of points) expect(env.currentAt(x, y, t).driftKn).toBeLessThanOrEqual(config.current.maxKn + 1e-9);
      expect(env.currentAt(world.width - 200, world.height / 2, t).driftKn).toBe(0);
    }
  });

  it('accepts the game settings in config/sim.json', () => {
    const game = JSON.parse(readFileSync(new URL('../config/sim.json', import.meta.url), 'utf8'));
    const env = createEnvironment(world, game);
    for (const [x, y] of points) {
      expect(Number.isFinite(env.windAt(x, y, 30).speedKn)).toBe(true);
      expect(env.currentAt(x, y, 30).driftKn).toBeLessThanOrEqual(env.settings.current.maxKn + 1e-9);
    }
  });

  it('rejects a missing seed', () => {
    expect(() => createEnvironment(world, { ...config, seed: undefined } as unknown as typeof config)).toThrow(/seed/);
  });
});

describe('bearings', () => {
  it('converts between bearings and vectors (y is south)', () => {
    expect(fromBearing(0, 1).y).toBeCloseTo(-1); // north is up
    expect(fromBearing(90, 1).x).toBeCloseTo(1);
    expect(toBearing({ x: -1, y: 0 })).toBeCloseTo(270);
  });
});
