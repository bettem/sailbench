// Seeded randomness. The same seed always gives the same numbers, on any
// machine, so a world can be recreated exactly from its seed.

/** Turn a seed (number or any string) into a 32-bit integer. */
export function hashSeed(seed: number | string): number {
  const s = String(seed);
  let h = 2166136261; // FNV-1a
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A random number generator returning values in [0, 1). (mulberry32) */
export function createRandom(seed: number | string): () => number {
  let a = hashSeed(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Smooth 3D Perlin noise, layered in octaves so it has both broad shapes and
 * finer detail. Returns roughly -1..1. One unit is one "feature" wide.
 *
 * Used with x, y for position and z for time: sliding along z makes a 2D
 * pattern that changes smoothly, with no jumps, as time passes.
 */
export function createNoise3D(random: () => number, octaves = 3): (x: number, y: number, z: number) => number {
  // A shuffled lookup table picks a pseudo-random gradient for each lattice corner.
  const perm = new Uint8Array(512);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];

  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  // Ken Perlin's 12 gradient directions (the edges of a cube).
  const grad = (h: number, x: number, y: number, z: number) => {
    switch (h % 12) {
      case 0: return x + y; case 1: return -x + y; case 2: return x - y; case 3: return -x - y;
      case 4: return x + z; case 5: return -x + z; case 6: return x - z; case 7: return -x - z;
      case 8: return y + z; case 9: return -y + z; case 10: return y - z; default: return -y - z;
    }
  };

  function perlin(x: number, y: number, z: number): number {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const X = xi & 255, Y = yi & 255, Z = zi & 255;
    const u = fade(xf), v = fade(yf), w = fade(zf);
    const A = perm[X] + Y, AA = perm[A] + Z, AB = perm[A + 1] + Z;
    const B = perm[X + 1] + Y, BA = perm[B] + Z, BB = perm[B + 1] + Z;
    return lerp(
      lerp(
        lerp(grad(perm[AA], xf, yf, zf), grad(perm[BA], xf - 1, yf, zf), u),
        lerp(grad(perm[AB], xf, yf - 1, zf), grad(perm[BB], xf - 1, yf - 1, zf), u), v),
      lerp(
        lerp(grad(perm[AA + 1], xf, yf, zf - 1), grad(perm[BA + 1], xf - 1, yf, zf - 1), u),
        lerp(grad(perm[AB + 1], xf, yf - 1, zf - 1), grad(perm[BB + 1], xf - 1, yf - 1, zf - 1), u), v),
      w,
    );
  }

  return (x, y, z) => {
    let sum = 0, amp = 1, freq = 1, total = 0;
    for (let o = 0; o < octaves; o++) {
      // Offset each octave so their lattices don't line up.
      sum += perlin(x * freq + o * 17.3, y * freq + o * 31.7, z * freq + o * 47.1) * amp;
      total += amp;
      amp *= 0.5;
      freq *= 2;
    }
    // Perlin noise rarely gets near ±1; stretch it to use more of the range.
    return Math.max(-1, Math.min(1, (sum / total) * 1.5));
  };
}
