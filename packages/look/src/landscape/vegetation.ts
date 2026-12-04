import type { Point2 } from "./points";
import { distanceToPolygonBoundary, pointInPolygon } from "./polygons";
import { distanceToSegment } from "./segments";
import type { LotEdge } from "./lot";
import type { Quality, LookId } from "./contracts";
import type { Surf, V3 } from "./mesh";
import type { Soup } from "./soup";
import { fork, pick, range } from "./noise";
import { addBed, addBlossoms, addHedge, addShrub, type PlantingKit, type PlantingTier } from "./planting";
import type { Terrain } from "./terrain";
import { addTreeline } from "./treeline";
import { addTree, type Species, type Tint, type TreeKit } from "./trees";

export { createTerrain, LAND } from "./terrain";
export type { Terrain } from "./terrain";

const MM = 0.001;

/** Foliage tints. The material applies a gentle share of the colour, so these read as shifts, not paint. */
export const TINTS: Record<Tint, string> = { spring: "#86a244", fresh: "#587a45", deep: "#3a5a3a", fir: "#264630", firLight: "#35603b" };
export const BLOOMS = ["#e8a0b6", "#f4efe2", "#edc94e", "#9b7cd2", "#e4794f"] as const;
/** Tintable plaster has the rough relief of bark and takes any colour exactly. */
const BARK = "#4c4640";
const BIRCH = "#e2ddd1";

interface Tier { lobe: number; lot: number; mid: number; line: number; woods: number; planting: PlantingTier }
const LITE_TIER: Tier = { lobe: 1, lot: 3, mid: 3, line: 60, woods: 12, planting: { shrub: 1, flowers: 0, hedgeStep: 1.2 } };
const TIERS: Record<Quality, Tier> = {
  smooth: { lobe: 1, lot: 5, mid: 6, line: 180, woods: 40, planting: { shrub: 1, flowers: 0.5, hedgeStep: 0.7 } },
  beautiful: { lobe: 3, lot: 8, mid: 11, line: 560, woods: 110, planting: { shrub: 2, flowers: 1, hedgeStep: 0.4 } },
};

const SIZE: Record<Species, [number, number, number]> = {
  // height range and the smallest worth planting
  oak: [7, 10, 5.5], linden: [5.5, 8, 4.5], spruce: [6, 10.5, 5], birch: [5.5, 8.5, 4.5], cypress: [4.5, 7.5, 4],
};
/** Crown radius as a share of height, for spacing. */
const CROWN: Record<Species, number> = { oak: 0.42, linden: 0.34, spruce: 0.24, birch: 0.2, cypress: 0.1 };
/** Farthest leaf or limb from the trunk as a share of height, lean included, so a crown never reaches a wall. */
export const REACH: Record<Species, number> = { oak: 0.66, linden: 0.52, spruce: 0.32, birch: 0.54, cypress: 0.13 };
const GARDEN: Species[] = ["oak", "birch", "spruce", "linden", "cypress", "birch", "oak", "spruce", "linden", "birch", "cypress", "oak"];
const NEIGHBOUR: Species[] = ["oak", "linden", "spruce", "birch", "oak", "spruce", "linden", "cypress", "birch", "oak"];

export interface SitePath { a: Point2; b: Point2; width: number }
export interface Opening { p: Point2; n: Point2 }
export interface ExteriorWall { a: Point2; b: Point2; thicknessMm: number; n: Point2 }

export interface LandscapeInput {
  /** Fast triangle soups for everything that grows. */
  soup: (name: string, look: LookId, castShadow: boolean, color?: string) => Soup;
  /** A real surface, for the soil of the beds. */
  solid: (name: string, look: LookId, castShadow: boolean, color?: string) => Surf;
  random: () => number;
  seed: number;
  quality: Quality;
  /** Drawn by the CPU: fewer trees, plainer planting. */
  lite?: boolean;
  base: number;
  terrain: Terrain;
  boundary: Point2[];
  /** The ground floor's outline. */
  footprint: Point2[];
  /** Every storey, roof and post above grade, for anything tall enough to reach them. */
  canopy: Point2[];
  /** Ground-floor rooms; nothing grows inside them, even in the notch of an irregular plan. */
  rooms: Point2[][];
  edges: LotEdge[];
  /** Plan unit vector pointing from the lot to the street. */
  outward: Point2;
  frontMid: Point2;
  paths: SitePath[];
  /** The stretches of the entrance route, in order; flowers line these. */
  routes: SitePath[][];
  terraces: SitePath[];
  doors: Opening[];
  windows: Opening[];
  walls: ExteriorWall[];
  streetDistance: (x: number, z: number) => number;
  center: Point2;
}

function treeKit(surf: LandscapeInput["soup"], prefix: string, cast: boolean): TreeKit {
  const leaf = (t: Tint) => surf(`${prefix}-${t}`, "foliage", cast, TINTS[t]);
  return {
    bark: surf(`${prefix}-bark`, "plaster-lime", cast, BARK),
    pale: surf(`${prefix}-birch-bark`, "plaster-lime", cast, BIRCH),
    leaves: { spring: leaf("spring"), fresh: leaf("fresh"), deep: leaf("deep"), fir: leaf("fir"), firLight: leaf("firLight") },
  };
}

/** Everything that grows: trees, hedges, beds, and the tree line out to the horizon. */
export function addVegetation(input: LandscapeInput): void {
  const { terrain, base, random: parent } = input;
  const tier = input.lite ? LITE_TIER : TIERS[input.quality];
  const garden = treeKit(input.soup, "garden", true);
  const mid = treeKit(input.soup, "grove", false);
  const far = treeKit(input.soup, "distance", false);
  const planting: PlantingKit = {
    leaves: garden.leaves,
    soil: input.solid("beds", "soil", false),
    blooms: BLOOMS.map((c, i) => input.soup(`bloom-${i}`, "leaf-blade", true, c)),
  };
  const at = (p: Point2): V3 => [p.x * MM, base, p.y * MM];

  // How much room a spot has, in mm, measured from things that must stay clear.
  const gapTo = (outline: Point2[]) => (p: Point2) => outline.length >= 3 ? (pointInPolygon(p, outline) ? 0 : distanceToPolygonBoundary(p, outline)) : Infinity;
  const houseGap = gapTo(input.footprint);
  const canopyGap = gapTo(input.canopy.length >= 3 ? input.canopy : input.footprint);
  const indoors = (p: Point2) => input.rooms.some(room => pointInPolygon(p, room) || distanceToPolygonBoundary(p, room) < 700);
  const pathGap = (p: Point2, skip?: SitePath) => input.paths.reduce((m, q) => q === skip ? m : Math.min(m, distanceToSegment(p, q.a, q.b) - q.width / 2), Infinity);
  const doorGap = (p: Point2) => input.doors.reduce((m, d) => Math.min(m, Math.hypot(p.x - d.p.x, p.y - d.p.y)), Infinity);
  // Use the outer mesh envelope including lean, not the decorative crown
  // spacing radius. Keep the whole entrance approach free of overhanging trees.
  const treeGap = (p: Point2) => Math.min(canopyGap(p) * MM - 1, pathGap(p) * MM - .4, doorGap(p) * MM - 1.5);
  const lotGap = (p: Point2) => pointInPolygon(p, input.boundary) ? distanceToPolygonBoundary(p, input.boundary) : -distanceToPolygonBoundary(p, input.boundary);
  /** True when a tree of this crown radius would stand in front of a window. */
  const blocksView = (p: Point2, crown: number, reach = 8500) => input.windows.some(w => {
    const dx = p.x - w.p.x, dy = p.y - w.p.y;
    const along = dx * w.n.x + dy * w.n.y, across = Math.abs(dx * -w.n.y + dy * w.n.x);
    return along > -400 && along < reach && across < 1700 + crown * 700;
  });
  // Metres of ground the street takes, measured outward from the front lot line.
  const alongStreet = (p: Point2) => ((p.x - input.frontMid.x) * input.outward.x + (p.y - input.frontMid.y) * input.outward.y) * MM;

  // 1. Trees in the yard.
  const planted: { p: Point2; r: number }[] = [];
  const yard = fork(parent);
  const bounds = input.boundary.reduce((b, p) => ({ x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x), y1: Math.max(b.y1, p.y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
  for (let i = 0; i < tier.lot; i++) {
    const species = GARDEN[i % GARDEN.length]!;
    const [lo, hi, smallest] = SIZE[species];
    let best: { p: Point2; height: number; score: number } | null = null;
    for (let attempt = 0; attempt < 34; attempt++) {
      const p = { x: range(yard, bounds.x0, bounds.x1), y: range(yard, bounds.y0, bounds.y1) };
      if (!pointInPolygon(p, input.boundary) || lotGap(p) < 1600 || alongStreet(p) > -2.6) continue;
      const room = treeGap(p) / REACH[species];
      const height = Math.min(range(yard, lo, hi), room);
      if (height < smallest) continue;
      const crown = height * CROWN[species];
      if (doorGap(p) * MM < 4 || blocksView(p, crown)) continue;
      if (planted.some(q => Math.hypot(p.x - q.p.x, p.y - q.p.y) * MM < (q.r + crown) * 0.85)) continue;
      const nearest = planted.reduce((m, q) => Math.min(m, Math.hypot(p.x - q.p.x, p.y - q.p.y) * MM), 14);
      const score = Math.min(nearest, 12) - 0.3 * Math.min(10, lotGap(p) * MM);
      if (!best || score > best.score) best = { p, height, score };
    }
    if (!best) continue;
    planted.push({ p: best.p, r: best.height * CROWN[species] });
    addTree(garden, { species, at: at(best.p), height: best.height, seed: 1 + Math.floor(yard() * 900), detail: tier.lobe }, yard);
  }

  // 2. Hedges along the side and back lot lines.
  const hedge = input.soup("hedges", "foliage", true, TINTS.fresh);
  const hedgeRandom = fork(parent);
  for (const edge of input.edges) {
    if (edge.side === "front") continue;
    const dx = edge.b.x - edge.a.x, dy = edge.b.y - edge.a.y, len = Math.hypot(dx, dy);
    if (len < 4000) continue;
    const ux = dx / len, uy = dy / len;
    // Inward is the side the lot's centre lies on.
    const mx = (edge.a.x + edge.b.x) / 2, my = (edge.a.y + edge.b.y) / 2;
    const probe = { x: mx - uy * 600, y: my + ux * 600 };
    const sign = pointInPolygon(probe, input.boundary) ? 1 : -1;
    const nx = -uy * sign, ny = ux * sign;
    const height = range(hedgeRandom, 1.15, 1.6), width = range(hedgeRandom, 0.75, 0.95);
    const point = (t: number): Point2 => ({ x: edge.a.x + ux * t + nx * 560, y: edge.a.y + uy * t + ny * 560 });
    const clear = (p: Point2) => houseGap(p) > 2400 && pathGap(p) > 800 && doorGap(p) > 2600;
    let run: number | null = null;
    const flush = (end: number) => {
      if (run !== null && end - run > 1500) {
        const a = point(run), b = point(end);
        addHedge(hedge, [a.x * MM, base, a.y * MM], [b.x * MM, base, b.y * MM], { height, width, step: tier.planting.hedgeStep, seed: 1 + Math.floor(hedgeRandom() * 900) });
      }
      run = null;
    };
    for (let t = 450; t <= len - 450; t += 400) {
      if (clear(point(t))) { if (run === null) run = t; } else flush(t - 400);
    }
    flush(len - 450);
  }

  // 3. Beds beside the entrance path and the terraces, shrubs along the house.
  const bedRandom = fork(parent);
  const bedKit = (): PlantingKit => {
    const first = Math.floor(bedRandom() * BLOOMS.length), second = (first + 1 + Math.floor(bedRandom() * (BLOOMS.length - 1))) % BLOOMS.length;
    return { ...planting, blooms: [planting.blooms[first]!, planting.blooms[second]!] };
  };
  let bedSeed = 1;
  const flank = (path: SitePath, s0: number, s1: number) => {
    const dx = path.b.x - path.a.x, dy = path.b.y - path.a.y, len = Math.hypot(dx, dy);
    if (len < s0 + s1 + 1800) return;
    const ux = dx / len, uy = dy / len;
    for (const side of [1, -1]) {
      const bedW = range(bedRandom, 0.85, 1.05) * 1000;
      const off = path.width / 2 + 300 + bedW / 2;
      const a = { x: path.a.x + ux * s0 - uy * off * side, y: path.a.y + uy * s0 + ux * off * side };
      const b = { x: path.a.x + ux * (len - s1) - uy * off * side, y: path.a.y + uy * (len - s1) + ux * off * side };
      let ok = true;
      for (let k = 0; k <= 6 && ok; k++) {
        const p = { x: a.x + (b.x - a.x) * k / 6, y: a.y + (b.y - a.y) * k / 6 };
        ok = houseGap(p) > 700 + bedW / 2 && lotGap(p) > 700 + bedW / 2 && doorGap(p) > 1500 && pathGap(p, path) > bedW / 2 + 150
          && !input.routes.some(route => route.includes(path) && route.some(q => q !== path && distanceToSegment(p, q.a, q.b) < q.width / 2 + bedW / 2 + 150));
      }
      if (ok) addBed(bedKit(), tier.planting, { a, b, width: bedW * MM, base, seed: bedSeed++ }, bedRandom);
    }
  };
  for (const route of input.routes) route.forEach((segment, i) => flank(segment, i === 0 ? 1300 : 500, i === route.length - 1 ? 1400 : 500));
  for (const terrace of input.terraces) flank(terrace, 400, 400);
  // Low shrubs hugging the walls between doors, to settle the house into the garden.
  for (const wall of input.walls) {
    const dx = wall.b.x - wall.a.x, dy = wall.b.y - wall.a.y, len = Math.hypot(dx, dy);
    for (let t = 1100; t < len - 900; t += range(bedRandom, 2000, 2800)) {
      if (bedRandom() < 0.38) continue;
      const off = wall.thicknessMm / 2 + 760;
      const p = { x: wall.a.x + dx / len * t + wall.n.x * off, y: wall.a.y + dy / len * t + wall.n.y * off };
      if (indoors(p) || doorGap(p) < 2300 || pathGap(p) < 900 || lotGap(p) < 1200 || input.terraces.some(q => distanceToSegment(p, q.a, q.b) < q.width / 2 + 700)) continue;
      const radius = range(bedRandom, 0.36, 0.5), height = range(bedRandom, 0.5, 0.78);
      const kit = bedKit();
      addShrub(kit, tier.planting, at(p), radius, height, bedRandom, 500 + Math.floor(t));
      if (bedRandom() < 0.5) addBlossoms(kit.blooms, tier.planting, at(p), radius * 0.7, height, bedRandom, 700 + Math.floor(t));
    }
  }

  // 4. Neighbouring gardens: full trees past the lot lines, thinner as they go. Some are placed on purpose in line with the windows.
  const grove = fork(parent);
  const spots: { p: Point2; forced: boolean }[] = [];
  for (const w of input.windows.filter((_, i) => i % 2 === 0).slice(0, 5)) {
    const along = range(grove, 15000, 32000), across = range(grove, 3500, 8000) * (grove() < 0.5 ? -1 : 1);
    spots.push({ p: { x: w.p.x + w.n.x * along - w.n.y * across, y: w.p.y + w.n.y * along + w.n.x * across }, forced: true });
  }
  for (let i = 0; i < tier.mid * 5; i++) {
    const angle = grove() * Math.PI * 2, reach = 5000 + 70000 * Math.pow(grove(), 1.3);
    spots.push({ p: { x: input.center.x + Math.cos(angle) * (reach + 14000), y: input.center.y + Math.sin(angle) * (reach + 14000) }, forced: false });
  }
  const placedMid: { p: Point2; r: number }[] = [];
  let count = 0;
  for (const spot of spots) {
    if (count >= tier.mid + 4) break;
    const species = pick(grove, NEIGHBOUR);
    const [lo, hi] = SIZE[species];
    const height = range(grove, lo, hi) * range(grove, 1, 1.4), crown = height * CROWN[species];
    const p = spot.p;
    const gap = lotGap(p);
    if (gap > -4000) continue;
    const s = alongStreet(p);
    if (s > -1 && s < 11.5) continue;
    if (input.streetDistance(p.x * MM, p.y * MM) < 3) continue;
    if (treeGap(p) < height * REACH[species]) continue;
    if (!spot.forced && blocksView(p, crown, 12000)) continue;
    if (placedMid.some(q => Math.hypot(p.x - q.p.x, p.y - q.p.y) * MM < (q.r + crown) * 0.8) || planted.some(q => Math.hypot(p.x - q.p.x, p.y - q.p.y) * MM < (q.r + crown) * 0.7)) continue;
    placedMid.push({ p, r: crown });
    count++;
    const y = terrain.surfaceAt(p.x * MM, p.y * MM);
    addTree(mid, { species, at: [p.x * MM, y - 0.05, p.y * MM], height, seed: 1 + Math.floor(grove() * 900), detail: Math.max(1, tier.lobe - 2), density: 0.7 }, grove);
  }

  // 5. Tree line and woodland out to the hills.
  addTreeline({
    random: fork(parent), center: [input.center.x * MM, input.center.y * MM], trees: tier.line, woods: tier.woods,
    lotDistance: terrain.lotDistance, streetDistance: input.streetDistance, groundAt: terrain.surfaceAt,
    leaves: far.leaves, bark: far.bark, seed: input.seed % 9973, radius: 2600,
  });
}
