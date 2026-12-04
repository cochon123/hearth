/**
 * The foundation the building stands on, from resolved supports and the engine's strip/pad rules (concept stage). No HouseModel adapter.
 * `foundationOf` is the one measure: a strip under every bearing and every outside wall of the lowest storey, a pad under every post that rests on the ground, the depth
 * below frost (and below a basement floor), the soil the sizes are for. `foundationMembers` lays the same facts as physical members, and the printed set's footing schedule,
 * foundation plan and sections read the facts: no second derivation anywhere.
 */
import type { ResolvedBuilding, Pt } from "./types";
import type { PhysicalMember } from "./physical-structure";
import { minStripWidthMm, padSideMm } from "@hearth/engine/structure";

/** A continuous footing under a wall of the lowest storey. Lengths in tenths of a millimetre, as the building's. */
export interface StripFact {
  /** `foundation/strip/<wall>` */
  id: string;
  wall: string;
  source: string[];
  a: Pt;
  b: Pt;
  /** The wall's own thickness. */
  wallThickness: number;
  width: number;
  /** The concrete's own depth. */
  thickness: number;
  storeysCarried: number;
  /** "bearing" carries the floor or roof above; "perimeter" is an outside wall that carries nothing but still needs frost protection. */
  reason: "bearing" | "perimeter";
}

/** A square pad under a post that stands on the ground. */
export interface PadFact {
  /** `foundation/pad/<post>` */
  id: string;
  post: string;
  source: string[];
  at: Pt;
  postSize: number;
  /** The post's foot, when it is higher than the pad's top (a pier is laid between). */
  postFoot: number;
  side: number;
  thickness: number;
  storeysCarried: number;
}

export interface FoundationFacts {
  /** The lowest storey the footings carry. */
  storey: string;
  /** The footings' underside below the lowest floor's ground, tenths of a millimetre. */
  depth: number;
  frostDepthMm: number;
  /** The soil the site says, or "unknown". */
  soil: string;
  /** Whether the sizes are for a soil with a bearing the tables know (else 100 kPa is presumed). */
  soilKnown: boolean;
  bearingKPa: number;
  climate: string;
  strips: StripFact[];
  pads: PadFact[];
}

const FROST: Record<string, number> = { cold: 12000, mixed: 7500, "hot-humid": 4500, "hot-dry": 4500 };
const SOIL: Record<string, number> = { rock: 300, gravel: 200, sand: 150, clay: 75, silt: 75 };
const roundUp = (n: number) => Math.ceil(n / 500) * 500;

export function foundationOf(b: ResolvedBuilding): FoundationFacts | null {
  const lowest = [...b.storeys].sort((a, c) => a.floor - c.floor || (a.id < c.id ? -1 : a.id > c.id ? 1 : 0))[0];
  if (!lowest) return null;
  const site = b.house.site, climate = b.house.climate ?? "mixed";
  const known = !!site?.soil && site.soil in SOIL;
  const bearing = site?.soil ? SOIL[site.soil] ?? 100 : 100;
  const depth = Math.max(FROST[climate] ?? 12000, lowest.floor < 0 ? -lowest.floor + 3000 : 0);
  const above = b.structure.storeys.find(s => s.storey === lowest.id)?.above ?? b.storeys.length - 1;
  const strips: StripFact[] = [];
  const pads: PadFact[] = [];
  for (const w of b.walls.filter(w => w.storey === lowest.id && (b.bearing.includes(w.wall) || b.outside.includes(w.wall)))) {
    const bears = b.bearing.includes(w.wall);
    const carried = bears ? above + 1 : 1;
    strips.push({
      id: `foundation/strip/${w.wall}`, wall: w.wall, source: w.source, a: w.axis[0], b: w.axis[1], wallThickness: w.thickness,
      width: Math.max(minStripWidthMm(carried, bearing) * 10, roundUp(w.thickness + 3000)), thickness: carried >= 3 ? 3000 : 2500,
      storeysCarried: carried, reason: bears ? "bearing" : "perimeter",
    });
  }
  for (const p of b.posts.filter(p => p.storey === lowest.id && b.structure.posts.some(s => s.post === p.post && s.support.kind === "ground"))) {
    const carried = above + 1;
    pads.push({
      id: `foundation/pad/${p.post}`, post: p.post, source: p.source, at: p.at, postSize: p.size, postFoot: p.z0,
      side: padSideMm(carried, p.size / 10, bearing) * 10, thickness: carried >= 3 ? 3000 : 2500, storeysCarried: carried,
    });
  }
  return { storey: lowest.id, depth, frostDepthMm: depth / 10, soil: site?.soil ?? "unknown", soilKnown: known, bearingKPa: bearing, climate, strips, pads };
}

export function foundationMembers(b: ResolvedBuilding): PhysicalMember[] {
  const f = foundationOf(b);
  if (!f) return [];
  const { depth, climate } = f;
  const members: PhysicalMember[] = [];
  const assumed = [{ code: "foundation.concept-sizing", reason: "Existing concept-stage strip/pad sizing rules; soil capacity, loads and reinforcement require verification." },
    { code: "foundation.frost-depth", reason: `Climate frost-depth rule (${climate}); verify against site ground conditions.` },
    ...(!f.soilKnown ? [{ code: "soil.default", reason: "100 kPa presumed bearing capacity until verified soil data is supplied." }] : [])];
  for (const w of f.strips) {
    const z = -depth + w.thickness / 2;
    members.push({ id: w.id, source: w.source, storey: f.storey, kind: "strip-footing", material: "concrete", a: { ...w.a, z }, b: { ...w.b, z }, width: w.width, depth: w.thickness, assumed });
  }
  for (const p of f.pads) {
    const padTop = -depth + p.thickness;
    if (p.postFoot > padTop) {
      const section = Math.min(p.side, Math.max(3000, roundUp(p.postSize + 1000)));
      members.push({ id: `foundation/pier/${p.post}`, source: p.source, storey: f.storey, kind: "pier", material: "concrete",
        a: { ...p.at, z: padTop }, b: { ...p.at, z: p.postFoot }, width: section, depth: section,
        bearings: { a: { kind: "seat", member: p.id } },
        assumed: [...assumed, { code: "pier.section", reason: "Concrete pier sized from the post with room for its base and anchors. Verify reinforcement and the post base." }],
      });
    }
    const z = -depth + p.thickness / 2;
    members.push({ id: p.id, source: p.source, storey: f.storey, kind: "pad-footing", material: "concrete", a: { ...p.at, x: p.at.x - p.side / 2, z }, b: { ...p.at, x: p.at.x + p.side / 2, z }, width: p.side, depth: p.thickness, assumed });
  }
  return members;
}
