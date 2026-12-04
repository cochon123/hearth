import type { V3 } from "./mesh";
import type { Soup } from "./soup";
import { addLobe, addTube } from "./foliage";
import { noise2, range } from "./noise";
import type { Tint } from "./trees";

export interface TreelineInput {
  random: () => number;
  /** Plan metres: where the house stands, the land is measured from here. */
  center: [number, number];
  /** Count of trees to try for the tree line, and of woodland blobs beyond it. */
  trees: number;
  woods: number;
  /** Lot distance and street distance so the line keeps off the yard and the road. */
  lotDistance: (x: number, z: number) => number;
  streetDistance: (x: number, z: number) => number;
  groundAt: (x: number, z: number) => number;
  leaves: Record<Tint, Soup>;
  bark: Soup;
  seed: number;
  radius: number;
}

/**
 * The countryside around the lot: copses and hedgerow trees from 60 m out,
 * then big dark woodland masses on the hills. All very low-poly and never
 * shadowed: from here they are silhouettes, and fog does the rest.
 */
export function addTreeline(o: TreelineInput): void {
  const [cx, cz] = o.center;
  // Copses first: tight groups that grow bigger and denser with distance read as woodland edge, not scattered lollipops.
  const copses = Math.max(6, Math.round(o.trees / 16));
  let placed = 0;
  for (let c = 0; c < copses * 3 && placed < o.trees; c++) {
    const distance = 70 + 950 * Math.pow(o.random(), 0.8);
    const a = o.random() * Math.PI * 2;
    const x = cx + Math.cos(a) * distance, z = cz + Math.sin(a) * distance;
    if (o.lotDistance(x, z) < 50 || o.streetDistance(x, z) < 26) continue;
    if (noise2(x / 260 + o.seed, z / 260, o.seed + 3) < 0.36) continue;
    const reach = 16 + distance * 0.11 + o.random() * 24;
    const target = Math.min(o.trees - placed, Math.round((6 + reach * reach / 150) * range(o.random, 0.8, 1.2)));
    // Each copse leans toward one family so neighbouring trees share a colour.
    const family = o.random();
    for (let i = 0; i < target; i++) {
      const r = reach * Math.sqrt(o.random()), t = o.random() * Math.PI * 2;
      const px = x + Math.cos(t) * r, pz = z + Math.sin(t) * r;
      if (o.lotDistance(px, pz) < 45 || o.streetDistance(px, pz) < 22) continue;
      placed++;
      const dist = Math.hypot(px - cx, pz - cz);
      tree([px, o.groundAt(px, pz), pz], range(o.random, 0.75, 1.3) * (1 + dist / 1000), dist, o, family);
    }
  }
  for (let i = 0; i < o.woods; i++) {
    const r = 420 + (o.radius * 0.9 - 420) * Math.pow(o.random(), 0.8);
    const a = o.random() * Math.PI * 2;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    if (o.streetDistance(x, z) < 40) continue;
    // Dense where the noise says woodland, nothing on the open fields between.
    if (noise2(x / 520 + o.seed, z / 520, o.seed + 5) < 0.47) continue;
    // A stretch of woodland: one long, flat-topped mass lying along a random axis.
    const R = range(o.random, 14, 30), alongX = o.random() < 0.5, y = o.groundAt(x, z);
    const tint: Tint = o.random() < 0.35 ? "fir" : o.random() < 0.55 ? "deep" : "fresh";
    const long = R * range(o.random, 1.7, 3), short = R * range(o.random, 0.9, 1.3);
    addLobe(o.leaves[tint], { center: [x, y + R * 0.42, z], radii: [alongX ? long : short, R * range(o.random, 0.55, 0.8), alongX ? short : long], lump: 0.32, freq: 1.3, seed: o.seed + i, detail: 1, crown: [x, y, z], crownRadii: [R * 1.5, R, R * 1.5], blend: 0.6, smooth: true, minY: y + 0.2 });
  }
}

function tree(at: V3, scale: number, distance: number, o: TreelineInput, family: number): void {
  // A copse is mostly one kind, with a few strangers.
  const pick = o.random() < 0.8 ? family : o.random();
  const detail = distance < 220 ? 1 : 0;
  const H = range(o.random, 9, 15) * scale;
  const seed = Math.floor(o.random() * 9999);
  if (pick < 0.5) {
    // Broadleaf: two or three overlapping lumps on a short trunk.
    const R = H * 0.36;
    const crown: V3 = [at[0], at[1] + H * 0.62, at[2]];
    const tint: Tint = o.random() < 0.4 ? "spring" : o.random() < 0.6 ? "fresh" : "deep";
    if (distance < 260) addTube(o.bark, [[at[0], at[1] - 0.2, at[2]], [at[0], at[1] + H * 0.45, at[2]]], [H * 0.032, H * 0.02], { sides: 5, safe: true });
    const lobes = distance < 260 ? 3 : 2;
    for (let i = 0; i < lobes; i++) {
      const a = o.random() * Math.PI * 2, d = i === 0 ? 0 : R * 0.45;
      addLobe(o.leaves[tint], { center: [crown[0] + Math.cos(a) * d, crown[1] + (i === 0 ? 0 : R * 0.1), crown[2] + Math.sin(a) * d], radii: [R * (i ? 0.7 : 1), R * 0.78 * (i ? 0.8 : 1), R * (i ? 0.7 : 1)], lump: 0.28, freq: 1.5, seed: seed + i, detail, crown, crownRadii: [R, R * 0.9, R], blend: 0.55, smooth: true, minY: at[1] + 0.5 });
    }
  } else if (pick < 0.82) {
    // Conifer: two stacked cones, cheaper than lobes and very recognisable at range.
    const R = H * 0.2;
    const tint: Tint = o.random() < 0.5 ? "fir" : "firLight";
    for (let i = 0; i < 2; i++) {
      const y0 = at[1] + H * (0.1 + i * 0.32), y1 = at[1] + H * (i ? 1 : 0.62), rr = R * (i ? 0.62 : 1);
      cone(o.leaves[tint], [at[0], y0, at[2]], rr, y1 - y0, 7);
    }
  } else {
    // Poplar: a tall, narrow lump.
    const w = H * 0.09;
    addLobe(o.leaves[o.random() < 0.5 ? "spring" : "fresh"], { center: [at[0], at[1] + H * 0.52, at[2]], radii: [w, H * 0.5, w], lump: 0.22, freq: 1.6, seed, detail, crown: [at[0], at[1] + H * 0.5, at[2]], crownRadii: [w, H * 0.5, w], blend: 0.4, smooth: true, minY: at[1] + 0.5 });
  }
}

/** A closed cone: sides and a flat underside, flat-shaded with a soft slope. */
function cone(surf: Soup, base: V3, radius: number, height: number, sides: number): void {
  const tip: V3 = [base[0], base[1] + height, base[2]];
  const slope = Math.atan2(height, radius);
  const ny = Math.cos(slope), nr = Math.sin(slope);
  for (let k = 0; k < sides; k++) {
    const a0 = (k / sides) * Math.PI * 2, a1 = ((k + 1) / sides) * Math.PI * 2;
    const p0: V3 = [base[0] + Math.cos(a0) * radius, base[1], base[2] + Math.sin(a0) * radius];
    const p1: V3 = [base[0] + Math.cos(a1) * radius, base[1], base[2] + Math.sin(a1) * radius];
    const n0: V3 = [Math.cos(a0) * nr, ny, Math.sin(a0) * nr], n1: V3 = [Math.cos(a1) * nr, ny, Math.sin(a1) * nr];
    const nt: V3 = [(n0[0] + n1[0]) / 2, ny, (n0[2] + n1[2]) / 2];
    surf.smoothTri(tip, p1, p0, nt, n1, n0);
    surf.tri(base, p0, p1);
  }
}
