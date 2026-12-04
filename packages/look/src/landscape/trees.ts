import type { V3 } from "./mesh";
import type { Soup } from "./soup";
import { addLobe, addTube } from "./foliage";
import { hash3, lerp, range } from "./noise";

/** Surfaces a tree writes into. The site owns materials; trees only pick a surface. */
export type Tint = "spring" | "fresh" | "deep" | "fir" | "firLight";
export interface TreeKit {
  bark: Soup;
  pale: Soup;
  leaves: Record<Tint, Soup>;
}

export type Species = "oak" | "linden" | "spruce" | "birch" | "cypress";

export interface TreeSpec {
  species: Species;
  /** Where the trunk meets the ground, world metres. */
  at: V3;
  height: number;
  seed: number;
  /** Icosphere detail of the big lobes; small lobes use one less. */
  detail: number;
  /** Share of the full lobe count to build (distant trees use fewer). */
  density?: number;
}

type Random = () => number;

const unit = (random: Random): V3 => {
  const z = random() * 2 - 1, t = random() * Math.PI * 2, r = Math.sqrt(1 - z * z);
  return [r * Math.cos(t), z, r * Math.sin(t)];
};

export function addTree(kit: TreeKit, spec: TreeSpec, random: Random): void {
  switch (spec.species) {
    case "oak": return broadleaf(kit, spec, random, { trunk: [0.28, 0.36], width: [0.36, 0.45], lobes: 11, sub: 8, tints: ["fresh", "spring", "deep"] });
    case "linden": return broadleaf(kit, spec, random, { trunk: [0.24, 0.3], width: [0.3, 0.36], lobes: 9, sub: 6, tints: ["spring", "fresh", "fresh"] });
    case "spruce": return spruce(kit, spec, random);
    case "birch": return birch(kit, spec, random);
    case "cypress": return cypress(kit, spec, random);
  }
}

interface BroadleafStyle { trunk: [number, number]; width: [number, number]; lobes: number; sub: number; tints: [Tint, Tint, Tint] }

function broadleaf(kit: TreeKit, spec: TreeSpec, random: Random, style: BroadleafStyle): void {
  const { at, height: H, seed } = spec;
  const density = spec.density ?? 1;
  const trunkH = Math.max(2.3, H * range(random, ...style.trunk));
  const lean: [number, number] = [range(random, -1, 1) * H * 0.05, range(random, -1, 1) * H * 0.05];
  const crownH = H - trunkH;
  const rx = H * range(random, ...style.width), rz = H * range(random, ...style.width), ry = crownH * 0.5;
  const crown: V3 = [at[0] + lean[0], at[1] + trunkH + crownH * 0.47, at[2] + lean[1]];
  const crownRadii: V3 = [rx, ry * 1.1, rz];
  const r0 = Math.max(0.1, H * 0.03);
  // Trunk: flared foot, slight sway, running up into the crown.
  const stops = [-0.12, 0.1, 0.35, 0.65, 1, 1.35];
  const radii = [1.6, 1.32, 1, 0.84, 0.62, 0.34].map(k => k * r0);
  const trunk = stops.map((f): V3 => {
    const t = Math.min(1, Math.max(0, f)), sway = Math.sin(t * 2.6 + seed) * H * 0.012;
    return [at[0] + lean[0] * t * t + sway, at[1] + (f <= 0.1 ? f * trunkH : (f <= 1 ? f : 1 + (f - 1) * 1.2) * trunkH) , at[2] + lean[1] * t * t - sway * 0.6];
  });
  addTube(kit.bark, trunk, radii, { sides: 7, safe: true });
  const mean = (rx + rz) / 2;
  const lobes = Math.max(4, Math.round(style.lobes * density)), subs = Math.round(style.sub * density);
  const centers: V3[] = [];
  const tint = (p: V3, i: number): Soup => {
    const h = (p[1] - (crown[1] - ry)) / (2 * ry) + (hash3(i, seed, 7, 3) - 0.5) * 0.5;
    return kit.leaves[h > 0.6 ? style.tints[1] : h > 0.28 ? style.tints[0] : style.tints[2]];
  };
  const head = at[1] + 2.15;
  const bigs: { c: V3; r: number; squash: number }[] = [];
  const put = (center: V3, radius: number, squash: number, lump: number, detail: number, i: number) => {
    const c: V3 = [center[0], Math.max(center[1], head + radius * squash), center[2]];
    addLobe(tint(c, i), { center: c, radii: [radius, radius * squash, radius], lump, freq: 1.7, seed: seed * 13 + i, detail, crown, crownRadii, blend: 0.55 });
    return c;
  };
  const big = (center: V3, radius: number, squash: number, i: number) => {
    const c = put(center, radius, squash, 0.2, spec.detail, i);
    bigs.push({ c, r: radius, squash });
    centers.push(c);
  };
  big(crown, mean * 0.62, 0.8, 0);
  for (let i = 1; i <= lobes; i++) {
    const u = unit(random);
    const k = range(random, 0.5, 0.78);
    big([crown[0] + u[0] * rx * k, crown[1] + u[1] * ry * k * 0.95, crown[2] + u[2] * rz * k], mean * range(random, 0.38, 0.52), range(random, 0.74, 0.92), i);
  }
  // Small lobes sit on the skin of the big ones, so the outline gets bumpy without anything floating loose.
  for (let i = 0; i < subs; i++) {
    const host = bigs[1 + Math.floor(random() * (bigs.length - 1))] ?? bigs[0]!;
    const u = unit(random);
    if (u[1] < -0.3) u[1] = -u[1];
    put([host.c[0] + u[0] * host.r * 0.82, host.c[1] + u[1] * host.r * host.squash * 0.82, host.c[2] + u[2] * host.r * 0.82], host.r * range(random, 0.38, 0.55), 0.85, 0.3, Math.max(1, spec.detail - 1), lobes + 1 + i);
  }
  // A few limbs that leave the trunk and disappear into the crown.
  const limbs = Math.min(centers.length - 1, Math.round(4 * Math.max(density, 0.5)));
  for (let i = 0; i < limbs; i++) {
    const target = centers[1 + Math.floor(random() * (centers.length - 1))]!;
    const t0 = range(random, 0.7, 1);
    const from: V3 = [at[0] + lean[0] * t0 * t0, at[1] + trunkH * t0, at[2] + lean[1] * t0 * t0];
    const mid: V3 = [lerp(from[0], target[0], 0.5), lerp(from[1], target[1], 0.5) - 0.15, lerp(from[2], target[2], 0.5)];
    const end: V3 = [lerp(from[0], target[0], 0.85), lerp(from[1], target[1], 0.85), lerp(from[2], target[2], 0.85)];
    addTube(kit.bark, [from, mid, end], [r0 * 0.5, r0 * 0.34, r0 * 0.16], { sides: 5, safe: true });
  }
}

function spruce(kit: TreeKit, spec: TreeSpec, random: Random): void {
  const { at, height: H } = spec;
  const density = spec.density ?? 1;
  const tiers = Math.max(5, Math.round((5 + H * 0.55) * (0.7 + density * 0.3)));
  const base = at[1] + Math.max(1.5, H * 0.14);
  const Rb = H * range(random, 0.2, 0.26);
  const spikes = density < 0.6 ? 6 : 9;
  addTube(kit.bark, [[at[0], at[1] - 0.1, at[2]], [at[0], at[1] + 0.3, at[2]], [at[0], at[1] + H * 0.9, at[2]]], [H * 0.024, H * 0.017, H * 0.006], { sides: 6, safe: true });
  for (let i = 0; i < tiers; i++) {
    const f = i / tiers;
    const y = lerp(base, at[1] + H * 0.96, Math.pow(f, 0.92));
    const R = Math.max(0.12, Rb * Math.pow(1 - f, 0.82) * range(random, 0.88, 1.08));
    const rise = (H - (y - at[1])) / (tiers - i) * 1.25 + R * 0.2;
    const hub: V3 = [at[0] + (random() - 0.5) * R * 0.08, y + rise, at[2] + (random() - 0.5) * R * 0.08];
    const under: V3 = [hub[0], y - R * 0.16, hub[2]];
    const spin = random() * Math.PI * 2;
    const ring: V3[] = []; const nTop: V3[] = []; const nUnder: V3[] = [];
    for (let k = 0; k < spikes * 2; k++) {
      const tip = k % 2 === 0;
      const a = spin + (k / (spikes * 2)) * Math.PI * 2 + (random() - 0.5) * 0.2;
      const r = R * (tip ? range(random, 0.88, 1.08) : range(random, 0.5, 0.64));
      const droop = tip ? -R * 0.2 * range(random, 0.4, 1) : R * 0.05;
      const p: V3 = [hub[0] + Math.cos(a) * r, y + droop, hub[2] + Math.sin(a) * r];
      ring.push(p);
      const out: V3 = [Math.cos(a), 0, Math.sin(a)];
      nTop.push(norm([out[0] * 0.72, 0.62 + (1 - f) * 0.1, out[2] * 0.72]));
      nUnder.push(norm([out[0] * 0.5, -0.86, out[2] * 0.5]));
    }
    const tint = kit.leaves[f > 0.55 || i % 3 === 2 ? "firLight" : "fir"];
    const nHub: V3 = [0, 1, 0], nUnderHub: V3 = [0, -1, 0];
    for (let k = 0; k < ring.length; k++) {
      const k2 = (k + 1) % ring.length;
      tint.smoothTri(hub, ring[k2]!, ring[k]!, nHub, nTop[k2]!, nTop[k]!);
      tint.smoothTri(under, ring[k]!, ring[k2]!, nUnderHub, nUnder[k]!, nUnder[k2]!);
    }
  }
}

function norm(n: V3): V3 {
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

function birch(kit: TreeKit, spec: TreeSpec, random: Random): void {
  const { at, height: H, seed } = spec;
  const density = spec.density ?? 1;
  const r0 = Math.max(0.05, H * 0.017);
  const lean: [number, number] = [range(random, -1, 1) * H * 0.07, range(random, -1, 1) * H * 0.07];
  const forkAt = range(random, 0.42, 0.55);
  const stems = random() < 0.5 ? 2 : 3;
  const crownBase = at[1] + Math.max(2.3, H * 0.34);
  const stemPaths: V3[][] = [];
  for (let s = 0; s < stems; s++) {
    const a = (s / stems) * Math.PI * 2 + random() * 0.8;
    const spread = H * 0.11 * (s === 0 ? 0.35 : 1);
    const path: V3[] = [];
    for (let i = 0; i <= 5; i++) {
      const f = i / 5;
      const out = Math.max(0, f - forkAt) / (1 - forkAt);
      const sway = Math.sin(f * 3 + seed + s) * H * 0.014;
      path.push([at[0] + lean[0] * f * f + sway + Math.cos(a) * spread * out * out, at[1] + (i === 0 ? -0.1 : f * H * 0.9 * (1 - s * 0.05)), at[2] + lean[1] * f * f + Math.sin(a) * spread * out * out]);
    }
    stemPaths.push(path);
    const taper = [1.4, 1.1, 0.9, 0.7, 0.5, 0.25].map(k => k * r0 * (s === 0 ? 1 : 0.62));
    addTube(kit.pale, path, taper, { sides: 6, safe: true });
  }
  const lobes = Math.max(5, Math.round(12 * density));
  const crown: V3 = [at[0] + lean[0], crownBase + (at[1] + H - crownBase) * 0.5, at[2] + lean[1]];
  const crownRadii: V3 = [H * 0.26, (at[1] + H - crownBase) * 0.55, H * 0.26];
  for (let i = 0; i < lobes; i++) {
    const path = stemPaths[i % stems]!;
    const f = range(random, 0.5, 1);
    const p = path[Math.min(path.length - 1, Math.round(f * (path.length - 1)))]!;
    const R = H * range(random, 0.13, 0.21);
    const c: V3 = [p[0] + (random() - 0.5) * H * 0.26, Math.max(crownBase + R, p[1] + (random() - 0.5) * H * 0.2), p[2] + (random() - 0.5) * H * 0.26];
    addLobe(kit.leaves[f > 0.7 ? "spring" : "fresh"], { center: c, radii: [R, R * range(random, 1.1, 1.45), R], lump: 0.26, freq: 1.8, seed: seed * 17 + i, detail: Math.max(1, spec.detail - 1), crown, crownRadii, blend: 0.5 });
  }
  // Fine twigs trailing off the stems keep the crown from reading as balloons.
  for (let i = 0; i < Math.min(4, lobes); i++) {
    const path = stemPaths[i % stems]!;
    const p = path[Math.min(path.length - 1, 3 + (i % 2))]!;
    const a = random() * Math.PI * 2;
    addTube(kit.pale, [p, [p[0] + Math.cos(a) * H * 0.09, p[1] + H * 0.05, p[2] + Math.sin(a) * H * 0.09]], [r0 * 0.34, r0 * 0.12], { sides: 4, safe: true });
  }
}

function cypress(kit: TreeKit, spec: TreeSpec, random: Random): void {
  const { at, height: H, seed } = spec;
  const density = spec.density ?? 1;
  const w = H * range(random, 0.075, 0.1);
  const crown: V3 = [at[0], at[1] + H * 0.5, at[2]];
  const crownRadii: V3 = [w * 1.2, H * 0.52, w * 1.2];
  addTube(kit.bark, [[at[0], at[1] - 0.1, at[2]], [at[0], at[1] + H * 0.25, at[2]]], [H * 0.014, H * 0.01], { sides: 5, safe: true });
  const n = Math.max(3, Math.round(5 * density));
  for (let i = 0; i < n; i++) {
    const f = (i + 0.5) / n;
    const y = at[1] + lerp(0.14, 0.88, f) * H;
    const taper = Math.sin(Math.PI * Math.min(1, 0.18 + f * 0.9)) * 0.55 + 0.45;
    addLobe(kit.leaves[i % 2 ? "fir" : "firLight"], { center: [at[0] + (random() - 0.5) * w * 0.2, y, at[2] + (random() - 0.5) * w * 0.2], radii: [w * taper, H * (0.55 / n + 0.06), w * taper], lump: 0.2, freq: 2, seed: seed * 19 + i, detail: Math.max(1, spec.detail - 1), crown, crownRadii, blend: 0.4 });
  }
}
