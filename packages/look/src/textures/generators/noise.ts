/**
 * Periodic noise for textures that must tile.
 *
 * Coordinates are continuous; `periodX` / `periodY` are the integer lattice
 * periods. Sampling at `x` and `x + periodX` returns the same value, so a
 * texture whose coordinates run exactly one period (or an integer multiple)
 * has no seam.
 */

const GRAD_X = new Float32Array([1, -1, 0, 0, 0.70710678, -0.70710678, 0.70710678, -0.70710678]);
const GRAD_Y = new Float32Array([0, 0, 1, -1, 0.70710678, 0.70710678, -0.70710678, -0.70710678]);

/** Integer hash in `[0, 2^32)`. */
export function hash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return (n ^ (n >>> 16)) >>> 0;
}

/** Hash in `[0, 1)`. */
export function hash01(ix: number, iy: number, seed: number): number {
  return hash2(ix, iy, seed) / 4294967296;
}

export function wrap(n: number, m: number): number {
  const r = n % m;
  return r < 0 ? r + m : r;
}

export function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1));
  return t * t * (3 - 2 * t);
}

function lattice(i: number, period: number): number {
  const r = i % period;
  return r < 0 ? r + period : r;
}

/**
 * Periodic gradient noise, roughly `0..1`.
 * `periodX` and `periodY` must be positive integers.
 */
export function noise2(x: number, y: number, periodX: number, periodY: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const ix = lattice(x0, periodX);
  const iy = lattice(y0, periodY);
  const ix1 = ix + 1 === periodX ? 0 : ix + 1;
  const iy1 = iy + 1 === periodY ? 0 : iy + 1;

  const h00 = hash2(ix, iy, seed) & 7;
  const h10 = hash2(ix1, iy, seed) & 7;
  const h01 = hash2(ix, iy1, seed) & 7;
  const h11 = hash2(ix1, iy1, seed) & 7;

  const d00 = GRAD_X[h00]! * fx + GRAD_Y[h00]! * fy;
  const d10 = GRAD_X[h10]! * (fx - 1) + GRAD_Y[h10]! * fy;
  const d01 = GRAD_X[h01]! * fx + GRAD_Y[h01]! * (fy - 1);
  const d11 = GRAD_X[h11]! * (fx - 1) + GRAD_Y[h11]! * (fy - 1);

  const xa = d00 + (d10 - d00) * sx;
  const xb = d01 + (d11 - d01) * sx;
  const n = xa + (xb - xa) * sy;
  return clamp01(n * 0.9 + 0.5);
}

/** Fractional Brownian motion, periodic over the same lattice as octave 0. */
export function fbm(
  x: number,
  y: number,
  periodX: number,
  periodY: number,
  octaves: number,
  seed: number,
): number {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let px = periodX;
  let py = periodY;
  let fx = x;
  let fy = y;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise2(fx, fy, px, py, seed + o * 1013);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
    px *= 2;
    py *= 2;
  }
  return norm > 0 ? sum / norm : 0;
}

/**
 * Gradient noise that repeats exactly once across a texture of `spanX` × `spanY`
 * metres when `freqX` / `freqY` features fit in that span. Frequencies are
 * integer feature counts so the lattice closes on the texture edge.
 */
export function texNoise(
  u: number,
  v: number,
  spanX: number,
  spanY: number,
  freqX: number,
  freqY: number,
  seed: number,
): number {
  const px = Math.max(1, freqX | 0);
  const py = Math.max(1, freqY | 0);
  return noise2((u / spanX) * px, (v / spanY) * py, px, py, seed);
}

export function texFbm(
  u: number,
  v: number,
  spanX: number,
  spanY: number,
  freqX: number,
  freqY: number,
  octaves: number,
  seed: number,
): number {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let fx = Math.max(1, freqX | 0);
  let fy = Math.max(1, freqY | 0);
  for (let o = 0; o < octaves; o++) {
    sum += amp * texNoise(u, v, spanX, spanY, fx, fy, seed + o * 1013);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return norm > 0 ? sum / norm : 0;
}

export interface Worley {
  /** Distance to the nearest feature, in cell units. */
  f1: number;
  /** Distance to the second nearest feature. */
  f2: number;
  /** Stable id of the nearest cell. */
  id: number;
}

/** Periodic Worley noise. `cellsX` / `cellsY` features tile across the span. */
export function texWorley(
  u: number,
  v: number,
  spanX: number,
  spanY: number,
  cellsX: number,
  cellsY: number,
  seed: number,
): Worley {
  const cxN = Math.max(1, cellsX | 0);
  const cyN = Math.max(1, cellsY | 0);
  const x = (u / spanX) * cxN;
  const y = (v / spanY) * cyN;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  let f1 = 8;
  let f2 = 8;
  let id = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cellX = cx + ox;
      const cellY = cy + oy;
      const ix = lattice(cellX, cxN);
      const iy = lattice(cellY, cyN);
      const h = hash2(ix, iy, seed);
      const jx = cellX + ((h & 255) / 255) * 0.78 + 0.11;
      const jy = cellY + (((h >>> 8) & 255) / 255) * 0.78 + 0.11;
      const dx = x - jx;
      const dy = y - jy;
      const d2 = dx * dx + dy * dy;
      if (d2 < f1) {
        f2 = f1;
        f1 = d2;
        id = h;
      } else if (d2 < f2) {
        f2 = d2;
      }
    }
  }
  return { f1: Math.sqrt(f1), f2: Math.sqrt(f2), id };
}
