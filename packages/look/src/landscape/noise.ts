/** Deterministic randomness and smooth noise shared by every landscape builder. */

export function seedOf(id: string): number {
  let seed = 2166136261;
  for (const c of id) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  return seed >>> 0;
}

export function seeded(id: string): () => number {
  let seed = seedOf(id);
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
}

/** Independent stream derived from a parent: adding a species never reshuffles the others. */
export function fork(random: () => number): () => number {
  let seed = (random() * 4294967296) >>> 0 || 1;
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
}

export function hash3(x: number, y: number, z: number, seed: number): number {
  let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483629) ^ Math.imul(seed | 0, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Smooth value noise in [0, 1]. */
export function noise3(x: number, y: number, z: number, seed: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
  const fx = fade(x - x0), fy = fade(y - y0), fz = fade(z - z0);
  const x1 = x0 + 1, y1 = y0 + 1, z1 = z0 + 1;
  const h000 = hash3(x0, y0, z0, seed), h100 = hash3(x1, y0, z0, seed), h010 = hash3(x0, y1, z0, seed), h110 = hash3(x1, y1, z0, seed);
  const h001 = hash3(x0, y0, z1, seed), h101 = hash3(x1, y0, z1, seed), h011 = hash3(x0, y1, z1, seed), h111 = hash3(x1, y1, z1, seed);
  const a = h000 + (h100 - h000) * fx, b = h010 + (h110 - h010) * fx;
  const c = h001 + (h101 - h001) * fx, d = h011 + (h111 - h011) * fx;
  const e = a + (b - a) * fy, f = c + (d - c) * fy;
  return e + (f - e) * fz;
}

export function noise2(x: number, y: number, seed: number): number {
  return noise3(x, y, 0.5, seed);
}

/** Fractal sum in roughly [0, 1]. */
export function fbm3(x: number, y: number, z: number, seed: number, octaves = 3): number {
  let sum = 0, amp = 0.5, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise3(x * f, y * f, z * f, seed + o * 101);
    norm += amp; amp *= 0.5; f *= 2.03;
  }
  return sum / norm;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a || 1)));
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function range(random: () => number, lo: number, hi: number): number {
  return lo + (hi - lo) * random();
}

export function pick<T>(random: () => number, items: readonly T[]): T {
  return items[Math.min(items.length - 1, Math.floor(random() * items.length))]!;
}
