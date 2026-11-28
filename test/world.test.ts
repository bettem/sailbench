import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createWorld, courseBounds, compassPoint, type MapData } from '../src/sim/world.ts';

const mapData: MapData = JSON.parse(readFileSync(new URL('../maps/fremantle.json', import.meta.url), 'utf8'));

describe('createWorld', () => {
  it('loads the default map', () => {
    const world = createWorld(mapData);
    expect(world.width).toBeGreaterThan(0);
    expect(world.land.length).toBeGreaterThan(0);
    expect(world.exclusionZone).not.toBeNull();
    expect(world.racecourse).not.toBeNull();
    expect(world.course.map(f => f.kind)).toEqual(['start', 'mark', 'gate', 'gate', 'finish']);
  });

  it('does not share arrays with the input data', () => {
    const world = createWorld(mapData);
    const original = mapData.land![0][0][0];
    world.land[0][0][0] = -1;
    world.racecourse![0][0] = -1;
    expect(mapData.land![0][0][0]).toBe(original);
    expect(mapData.racecourse![0][0]).not.toBe(-1);
  });

  it('defaults missing zones to null', () => {
    const world = createWorld({ width: 10, height: 10 });
    expect(world.exclusionZone).toBeNull();
    expect(world.racecourse).toBeNull();
  });

  it('rejects course features with the wrong number of points or an unknown kind', () => {
    expect(() => createWorld({ width: 10, height: 10, course: [{ kind: 'start', points: [[0, 0]] }] })).toThrow();
    expect(() => createWorld({ width: 10, height: 10, course: [{ kind: 'mark', points: [[0, 0], [1, 1]] }] })).toThrow();
    expect(() => createWorld({ width: 10, height: 10, course: [{ kind: 'buoy', points: [[0, 0]] }] })).toThrow();
  });

  it('rejects a map without a size', () => {
    expect(() => createWorld({ width: 0, height: 100 })).toThrow();
  });

  it('rejects a polygon with fewer than 3 points', () => {
    expect(() => createWorld({ width: 10, height: 10, land: [[[0, 0], [1, 1]]] })).toThrow();
    expect(() => createWorld({ width: 10, height: 10, racecourse: [[0, 0], [1, 1]] })).toThrow();
  });

  it('course bounds wrap the racecourse, or the whole map without one', () => {
    const world = createWorld({ width: 100, height: 50, racecourse: [[10, 20], [40, 5], [30, 45]] });
    expect(courseBounds(world)).toEqual({ minX: 10, minY: 5, maxX: 40, maxY: 45 });
    expect(courseBounds(createWorld({ width: 100, height: 50 })))
      .toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 50 });
  });

  it('reads wind, defaulting to calm and normalising the bearing', () => {
    expect(createWorld({ width: 10, height: 10 }).wind).toEqual({ fromDeg: 0, speedKn: 0 });
    expect(createWorld({ width: 10, height: 10, wind: { fromDeg: -90, speedKn: 12 } }).wind)
      .toEqual({ fromDeg: 270, speedKn: 12 });
    expect(() => createWorld({ width: 10, height: 10, wind: { fromDeg: 0, speedKn: -1 } })).toThrow();
  });
});

describe('compassPoint', () => {
  it('names the nearest of 16 points', () => {
    expect(compassPoint(0)).toBe('N');
    expect(compassPoint(45)).toBe('NE');
    expect(compassPoint(230)).toBe('SW');
    expect(compassPoint(350)).toBe('N');
    expect(compassPoint(-90)).toBe('W');
  });
});
