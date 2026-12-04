/**
 * Height-field → tangent-space normal, cavity AO, and ORM packing.
 *
 * Normals are OpenGL / three.js: +X right, +Y toward +V, +Z out.
 * Buffer row 0 is V = 0. Height is dimensionless `0..1`; `reliefM` is the
 * world depth of value 1, so the slope stays the same at every resolution.
 */

import { clamp01 } from "./noise";

export interface FieldBuffers {
  size: number;
  spanX: number;
  spanY: number;
  /** `0..1` relief before it is scaled by `reliefM`. */
  height: Float32Array;
  /** RGBA8 sRGB albedo. */
  albedo: Uint8Array;
  /** Linear roughness, one byte per pixel. */
  rough: Uint8Array;
  /** Linear metalness, one byte per pixel. */
  metal: Uint8Array;
}

export function makeFields(
  size: number,
  spanX: number,
  spanY: number,
  metalness: number,
): FieldBuffers {
  const pixels = size * size;
  const albedo = new Uint8Array(pixels * 4);
  const metal = new Uint8Array(pixels);
  metal.fill((clamp01(metalness) * 255 + 0.5) | 0);
  return {
    size,
    spanX,
    spanY,
    height: new Float32Array(pixels),
    albedo,
    rough: new Uint8Array(pixels),
    metal,
  };
}

export function writePixel(
  fields: FieldBuffers,
  i: number,
  r: number,
  g: number,
  b: number,
  height: number,
  roughness: number,
): void {
  const o = i * 4;
  fields.albedo[o] = byte(r);
  fields.albedo[o + 1] = byte(g);
  fields.albedo[o + 2] = byte(b);
  fields.albedo[o + 3] = 255;
  fields.height[i] = height < 0 ? 0 : height > 1 ? 1 : height;
  fields.rough[i] = byte(roughness);
}

function byte(n: number): number {
  if (n <= 0) return 0;
  if (n >= 1) return 255;
  return (n * 255 + 0.5) | 0;
}

/**
 * Sobel derivatives, wrapped so every neighbour continues across the border.
 * Normals tilt against the height gradient, with +V encoded in green.
 */
export function normalsFromHeight(
  height: Float32Array,
  size: number,
  spanX: number,
  spanY: number,
  reliefM: number,
): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const pixelX = spanX / size;
  const pixelY = spanY / size;
  const sx = reliefM / (8 * pixelX);
  const sy = reliefM / (8 * pixelY);
  for (let y = 0; y < size; y++) {
    const ym = y === 0 ? size - 1 : y - 1;
    const yp = y + 1 === size ? 0 : y + 1;
    const row = y * size;
    const rowM = ym * size;
    const rowP = yp * size;
    for (let x = 0; x < size; x++) {
      const xm = x === 0 ? size - 1 : x - 1;
      const xp = x + 1 === size ? 0 : x + 1;
      const dhdx = (height[rowM + xp]! + 2 * height[row + xp]! + height[rowP + xp]! - height[rowM + xm]! - 2 * height[row + xm]! - height[rowP + xm]!) * sx;
      const dhdy = (height[rowP + xm]! + 2 * height[rowP + x]! + height[rowP + xp]! - height[rowM + xm]! - 2 * height[rowM + x]! - height[rowM + xp]!) * sy;
      let nx = -dhdx;
      let ny = -dhdy;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const o = (row + x) * 4;
      out[o] = byte(nx * 0.5 + 0.5);
      out[o + 1] = byte(ny * 0.5 + 0.5);
      out[o + 2] = byte(nz * 0.5 + 0.5);
      out[o + 3] = 255;
    }
  }
  return out;
}

/**
 * Ambient occlusion from how deep a pixel sits relative to a small wrapped
 * neighbourhood. `1` is open, lower is a cavity. Packed into ORM red.
 */
export function aoFromHeight(height: Float32Array, size: number, strength: number): Uint8Array {
  const out = new Uint8Array(size * size);
  const radius = Math.max(1, Math.round(size / 96));
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const h = height[row + x]!;
      let acc = 0;
      let n = 0;
      for (let oy = -radius; oy <= radius; oy += radius) {
        const yy = y + oy;
        const wy = yy < 0 ? yy + size : yy >= size ? yy - size : yy;
        const r = wy * size;
        for (let ox = -radius; ox <= radius; ox += radius) {
          if (ox === 0 && oy === 0) continue;
          const xx = x + ox;
          const wx = xx < 0 ? xx + size : xx >= size ? xx - size : xx;
          acc += height[r + wx]!;
          n++;
        }
      }
      const blur = n > 0 ? acc / n : h;
      const cavity = (blur - h) * strength;
      out[row + x] = byte(clamp01(1 - cavity));
    }
  }
  return out;
}

/** R = AO, G = roughness, B = metalness, A = 1. */
export function packOrm(ao: Uint8Array, rough: Uint8Array, metal: Uint8Array): Uint8Array {
  const pixels = ao.length;
  const out = new Uint8Array(pixels * 4);
  for (let i = 0; i < pixels; i++) {
    const o = i * 4;
    out[o] = ao[i]!;
    out[o + 1] = rough[i]!;
    out[o + 2] = metal[i]!;
    out[o + 3] = 255;
  }
  return out;
}
