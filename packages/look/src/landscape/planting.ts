import type { Point2 } from "./points";
import { addHorizontal, addRingSides, type Surf, type V3 } from "./mesh";
import type { Soup } from "./soup";
import { addLobe, smoothQuad, smoothTriFacing } from "./foliage";
import { fbm3, lerp, noise3, pick, range } from "./noise";
import type { Tint } from "./trees";

type Random = () => number;
const MM = 0.001;

export interface PlantingTier {
  /** Icosphere detail for shrubs. */
  shrub: number;
  /** Petals per cluster multiplier. */
  flowers: number;
  /** Hedge section length, metres. */
  hedgeStep: number;
}

export interface PlantingKit {
  leaves: Record<Tint, Soup>;
  soil: Surf;
  /** One surface per petal colour. */
  blooms: readonly Soup[];
}

const SHRUB_TINTS: Tint[] = ["fresh", "deep", "spring", "fresh"];

/** A soft, noisy hedge between two ground points, a rounded box swept along the line. */
export function addHedge(surf: Soup, a: V3, b: V3, o: { height: number; width: number; step: number; seed: number }): void {
  const dx = b[0] - a[0], dz = b[2] - a[2], length = Math.hypot(dx, dz);
  if (length < 0.6) return;
  const ux = dx / length, uz = dz / length, lx = -uz, lz = ux;
  const sections = Math.max(2, Math.round(length / o.step));
  // Profile in (lateral, up) as fractions of half-width and height, bottom left round to bottom right.
  const profile: [number, number][] = [[-1, -0.05], [-1.02, 0.4], [-0.96, 0.76], [-0.7, 0.95], [-0.28, 1], [0.28, 1], [0.7, 0.95], [0.96, 0.76], [1.02, 0.4], [1, -0.05]];
  const outward: [number, number][] = profile.map((p, i) => {
    const q = profile[Math.max(0, i - 1)]!, r = profile[Math.min(profile.length - 1, i + 1)]!;
    const tx = r[0] - q[0], ty = r[1] - q[1], l = Math.hypot(tx, ty) || 1;
    return [-ty / l, tx / l];
  });
  const rows: { p: V3; n: V3 }[][] = [];
  for (let s = 0; s <= sections; s++) {
    const t = s / sections;
    const px = a[0] + dx * t, pz = a[2] + dz * t, py = lerp(a[1], b[1], t);
    const h = o.height * (0.9 + 0.2 * noise3(px * 0.35, 0, pz * 0.35, o.seed));
    const w = o.width * (0.5 + 0.06 * noise3(px * 0.5, 1.7, pz * 0.5, o.seed + 1)) * (1 + 0.1 * (noise3(px * 0.5, 3, pz * 0.5, o.seed + 3) - 0.5));
    const row: { p: V3; n: V3 }[] = [];
    for (let j = 0; j < profile.length; j++) {
      const [pl, pu] = profile[j]!, [nl, nu] = outward[j]!;
      let x = px + lx * pl * w, y = py + pu * h, z = pz + lz * pl * w;
      // Fluffy surface: bumps of a few centimetres, bigger swells every metre or so.
      const bump = (fbm3(x * 2.6, y * 2.6, z * 2.6, o.seed + 5, 2) - 0.5) * 0.16 + (noise3(x * 0.9, y * 0.9, z * 0.9, o.seed + 9) - 0.5) * 0.12;
      x += lx * nl * bump; z += lz * nl * bump; y += nu * bump * 0.9;
      const jx = (noise3(x * 3, y * 3, z * 3, o.seed + 11) - 0.5) * 0.5, jz = (noise3(x * 3, y * 3, z * 3, o.seed + 13) - 0.5) * 0.5;
      let nx = lx * nl + jx, ny = nu + (noise3(x * 3, y * 3, z * 3, o.seed + 17) - 0.5) * 0.3, nz = lz * nl + jz;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      row.push({ p: [x, y, z], n: [nx, ny, nz] });
    }
    rows.push(row);
  }
  for (let s = 0; s < sections; s++) for (let j = 0; j + 1 < profile.length; j++) {
    const A = rows[s]![j]!, B = rows[s]![j + 1]!, C = rows[s + 1]![j + 1]!, D = rows[s + 1]![j]!;
    smoothQuad(surf, A.p, B.p, C.p, D.p, A.n, B.n, C.n, D.n);
  }
  // Close the ends so a hedge run never shows its hollow.
  for (const [s, dir] of [[0, -1], [sections, 1]] as const) {
    const row = rows[s]!;
    const centre: V3 = [(row[0]!.p[0] + row[row.length - 1]!.p[0]) / 2, a[1] + o.height * 0.5, (row[0]!.p[2] + row[row.length - 1]!.p[2]) / 2];
    const n: V3 = [ux * dir, 0, uz * dir];
    for (let j = 0; j + 1 < row.length; j++) smoothTriFacing(surf, row[j]!.p, row[j + 1]!.p, centre, n);
  }
}

/** A mound of leaf lumps, flat underneath, sitting on the ground. */
export function addShrub(kit: PlantingKit, tier: PlantingTier, at: V3, radius: number, height: number, random: Random, seed: number): void {
  const lobes = radius > 0.6 ? 4 : 3;
  const crown: V3 = [at[0], at[1] + height * 0.45, at[2]];
  const crownRadii: V3 = [radius, height * 0.62, radius];
  const tint = kit.leaves[pick(random, SHRUB_TINTS)];
  for (let i = 0; i < lobes; i++) {
    const a = random() * Math.PI * 2, d = i === 0 ? 0 : radius * range(random, 0.35, 0.6);
    const r = radius * (i === 0 ? range(random, 0.7, 0.85) : range(random, 0.5, 0.68));
    const center: V3 = [at[0] + Math.cos(a) * d, at[1] + height * range(random, 0.32, 0.5), at[2] + Math.sin(a) * d];
    addLobe(tint, { center, radii: [r, height * range(random, 0.42, 0.56), r], lump: 0.24, freq: 1.8, seed: seed * 7 + i, detail: tier.shrub, crown, crownRadii, blend: 0.5, minY: at[1] + 0.03 });
  }
}

/** A loose bunch of petals riding on top of a shrub or low mound. */
export function addBlossoms(surfs: readonly Soup[], tier: PlantingTier, at: V3, spread: number, height: number, random: Random, seed: number): void {
  const count = Math.max(2, Math.round(range(random, 4, 7) * Math.min(1.3, tier.flowers)));
  const colour = surfs[Math.floor(random() * surfs.length)]!;
  for (let i = 0; i < count; i++) {
    const a = random() * Math.PI * 2, d = spread * Math.sqrt(random());
    const up = height * (0.78 + 0.3 * (1 - d / spread) + random() * 0.14);
    const r = range(random, 0.04, 0.07);
    addLobe(colour, { center: [at[0] + Math.cos(a) * d, at[1] + up, at[2] + Math.sin(a) * d], radii: [r, r * 0.72, r], lump: 0.16, freq: 2, seed: seed * 5 + i, detail: tier.flowers >= 1 ? 1 : 0, crown: at, crownRadii: [1, 1, 1], blend: 0, smooth: true, safe: true });
  }
}

export interface BedOptions {
  /** Plan millimetres: the two ends of the bed's centre line. */
  a: Point2;
  b: Point2;
  /** Bed width, metres. */
  width: number;
  base: number;
  seed: number;
}

/** A raised soil strip with a row of shrubs, low mounds and a spill of flowers. */
export function addBed(kit: PlantingKit, tier: PlantingTier, o: BedOptions, random: Random): void {
  const ax = o.a.x * MM, az = o.a.y * MM, bx = o.b.x * MM, bz = o.b.y * MM;
  const length = Math.hypot(bx - ax, bz - az);
  if (length < 1.2) return;
  const ux = (bx - ax) / length, uz = (bz - az) / length, lx = -uz, lz = ux, hw = o.width / 2;
  // Soft outline: a strip with rounded ends whose edges wander a little.
  const us = new Set([0, length]);
  for (const f of [0.12, 0.35, 0.65, 0.9]) { us.add(Math.min(length / 2, hw * f)); us.add(Math.max(length / 2, length - hw * f)); }
  const mid = Math.max(1, Math.round(length / 0.8));
  for (let i = 1; i < mid; i++) us.add((i / mid) * length);
  const sorted = [...us].sort((p, q) => p - q);
  const edge = (u: number, side: number): Point2 => {
    const round = Math.min(1, Math.sqrt(Math.max(0, 1 - ((hw - Math.min(u, hw)) / hw) ** 2)), Math.sqrt(Math.max(0, 1 - ((hw - Math.min(length - u, hw)) / hw) ** 2)));
    const w = hw * round + (noise3(u * 0.9 + o.seed, side, 0, o.seed) - 0.5) * 0.2 * round;
    return { x: (ax + ux * u + lx * side * w) / MM, y: (az + uz * u + lz * side * w) / MM };
  };
  const ring: Point2[] = sorted.map(u => edge(u, 1));
  for (let i = sorted.length - 2; i >= 1; i--) ring.push(edge(sorted[i]!, -1));
  const top = o.base + 0.05;
  addHorizontal(kit.soil, ring, [], top, 1);
  addRingSides(kit.soil, ring, o.base - 0.01, top);

  const at = (u: number, side: number): V3 => [ax + ux * u + lx * side, top - 0.01, az + uz * u + lz * side];
  const pitch = 0.95;
  const n = Math.max(2, Math.floor(length / pitch));
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) * (length / n) + (random() - 0.5) * 0.2;
    const side = (random() - 0.5) * hw * 0.5;
    const big = i % 3 !== 1;
    const radius = big ? range(random, 0.38, 0.52) : range(random, 0.24, 0.32);
    const height = big ? range(random, 0.5, 0.85) : range(random, 0.26, 0.4);
    const center = at(u, side);
    addShrub(kit, tier, center, radius, height, random, o.seed * 31 + i);
    if (random() < (big ? 0.55 : 0.9)) addBlossoms(kit.blooms, tier, center, radius * 0.75, height, random, o.seed * 37 + i);
  }
  // A few low flowers in the gaps so the bed never shows bare soil.
  for (let i = 0; i < n; i++) {
    const u = (i + 1) * (length / (n + 1)) + (random() - 0.5) * 0.25;
    const centre = at(u, (random() > 0.5 ? 1 : -1) * hw * 0.35);
    addBlossoms(kit.blooms, tier, centre, 0.2, 0.22, random, o.seed * 41 + i);
  }
}
