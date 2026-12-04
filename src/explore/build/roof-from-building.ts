/**
 * A roof of the walkthrough drawn from the compiler's building: the planes the compiler made over the outline it worked out (the same roof the 3D view draws), with the walkthrough's own surfaces,
 * finish, fascia, gutter and downpipes (`roof-parts.ts`). The old house's roof says *which* roof this is (its id, its storey, the finish the person chose on it), found through the building's
 * ids; the old house's outline is the wall line, which is where the attic is closed under the roof.
 *
 * Step 5 of docs/rebuild/PLAN.md, first slice of the walkthrough.
 */
import { Geo, roofEdges } from "@hearth/scene";
import type { RoofPlane, RoofSolid } from "@hearth/compiler";
import type { Point2 } from "@/core/geometry/points";
import type { RoofElement } from "@/core/model/elements";
import type { ExploreShellContext } from "../contracts";
import { planAt, vadd, vnorm, vscale, type V3 } from "./mesh";
import { siteGrade } from "./entrance";
import { addDownpipes, addFlatRoof, ROOF_CORE_M, roofEdge, type RoofSurfs } from "./roof-parts";

const M = 1e-4;
type P3 = { x: number; y: number; z: number };
const world = (p: P3): V3 => [p.x * M, p.z * M, p.y * M];

/** The compiler's roofs that stand for this old roof. */
function roofsOf(ctx: ExploreShellContext, roof: RoofElement): RoofSolid[] {
  const compiled = ctx.compiled;
  return compiled.building.roofs.filter((r) => r.source.some((s) => compiled.oldIdOf(s) === roof.id));
}

/** Draws the roof from the building. A roof the building has no solid for is not drawn. `closeAttic`: shut the gap under a pitched roof at the wall line. */
export function buildRoofFromBuilding(ctx: ExploreShellContext, roof: RoofElement, wallLine: readonly Point2[], elevationMm: number, surfs: RoofSurfs, closeAttic: boolean): void {
  const solids = roofsOf(ctx, roof);
  const ground = siteGrade(ctx.model).y;
  for (const solid of solids) {
    const flat = solid.planes.filter((p) => p.kind !== "slope");
    for (const plane of flat) {
      const z = plane.ring[0]?.z;
      if (z === undefined || plane.ring.length < 3) continue;
      // a flat roof is level at the height of the top plate, with its slab on the walls
      addFlatRoof(surfs, plane.ring.map(plan), plane.holes.map((h) => h.map(plan)), z / 10);
    }
    const slopes = solid.planes.filter((p) => p.kind === "slope");
    if (slopes.length === 0) continue;
    const geo = new Geo();
    for (const plane of slopes) geo.face(plane.ring as P3[], plane.holes as P3[][], "up");
    const p = geo.positions;
    for (let i = 0; i + 8 < p.length; i += 9) {
      const a: V3 = [p[i]!, p[i + 1]!, p[i + 2]!], b: V3 = [p[i + 3]!, p[i + 4]!, p[i + 5]!], c: V3 = [p[i + 6]!, p[i + 7]!, p[i + 8]!];
      surfs.cover.tri(a, b, c);
      const down: V3 = [0, -ROOF_CORE_M, 0];
      surfs.core.tri(vadd(a, down), vadd(c, down), vadd(b, down));
    }
    const eaves: { a: V3; b: V3 }[] = [];
    for (const edge of roofEdges(solid)) {
      const gutter = roofEdge(surfs, world(edge.a), world(edge.b), [edge.out.x, 0, edge.out.y]);
      if (gutter) eaves.push(gutter);
    }
    addDownpipes(surfs, eaves, ground, (p) => towardWall(wallLine, p));
    if (closeAttic) closeUnder(surfs, wallLine, slopes, elevationMm);
  }
}

/** Where a downpipe at `p` (world metres) comes down against the wall: the point of the wall line nearest to it, drawn back a pipe's width and a little from the wall's middle, as the old house's pipes stood. Null if the wall line is not near. */
function towardWall(wallLine: readonly Point2[], p: V3): [number, number] | null {
  let best: { x: number; z: number; d: number } | null = null;
  for (let i = 0; i < wallLine.length; i++) {
    const a = wallLine[i]!, b = wallLine[(i + 1) % wallLine.length]!;
    const ax = a.x * 0.001, az = a.y * 0.001, dx = (b.x - a.x) * 0.001, dz = (b.y - a.y) * 0.001;
    const len2 = dx * dx + dz * dz;
    const t = len2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[2] - az) * dz) / len2));
    const x = ax + dx * t, z = az + dz * t;
    const d = Math.hypot(p[0] - x, p[2] - z);
    if (!best || d < best.d) best = { x, z, d };
  }
  if (!best || best.d > 1.5) return null;
  // the pipe stood 90 mm out of the wall's middle, in the old view
  const back = Math.max(0, best.d - 0.09);
  return best.d < 1e-6 ? null : [p[0] + ((best.x - p[0]) / best.d) * back, p[2] + ((best.z - p[2]) / best.d) * back];
}

const plan = (p: P3): Point2 => ({ x: p.x / 10, y: p.y / 10 });

/**
 * Shut the gap between the walls' tops and the roof's underside along the wall line (the old house's outline of the roof). Along each edge the roof's height is linear between the places the
 * edge crosses a line the roof's planes meet on, so it is closed in stretches, each at the height of the plane it is under.
 */
function closeUnder(surfs: RoofSurfs, wallLine: readonly Point2[], planes: readonly RoofPlane[], elevationMm: number): void {
  const ringSign = wallLine.reduce((sum, p, i) => { const q = wallLine[(i + 1) % wallLine.length]!; return sum + p.x * q.y - q.x * p.y; }, 0) >= 0 ? 1 : -1;
  const bottom = elevationMm * 0.001 - 0.002;
  const at = planes.map(heightOf);
  for (let i = 0; i < wallLine.length; i++) {
    const a = wallLine[i]!, b = wallLine[(i + 1) % wallLine.length]!;
    const out = vnorm([(b.y - a.y) * ringSign, 0, (a.x - b.x) * ringSign]);
    const cuts = [0, 1];
    for (const plane of planes) {
      const ring = plane.ring;
      for (let k = 0; k < ring.length; k++) {
        const t = crossing(a, b, plan(ring[k]!), plan(ring[(k + 1) % ring.length]!));
        if (t !== null) cuts.push(t);
      }
    }
    cuts.sort((x, y) => x - y);
    for (let j = 0; j + 1 < cuts.length; j++) {
      const t0 = cuts[j]!, t1 = cuts[j + 1]!;
      if (t1 - t0 < 1e-6) continue;
      const mid = lerp(a, b, (t0 + t1) / 2);
      const under = planes.findIndex((plane) => inside(mid, plane));
      if (under < 0) continue;
      const height = at[under]!;
      const p = lerp(a, b, t0), q = lerp(a, b, t1);
      const pa = planAt(p, bottom), pb = planAt(q, bottom), qa = planAt(p, height(p) - ROOF_CORE_M), qb = planAt(q, height(q) - ROOF_CORE_M);
      surfs.core.oriented(pa, pb, qb, qa, out);
      surfs.core.oriented(pa, qa, qb, pb, vscale(out, -1));
    }
  }
}

const lerp = (a: Point2, b: Point2, t: number): Point2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Where the segment `a`-`b` crosses the segment `c`-`d`, as a place along `a`-`b` (0 to 1, ends not counted), or null. */
function crossing(a: Point2, b: Point2, c: Point2, d: Point2): number | null {
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  return t > 1e-6 && t < 1 - 1e-6 && u >= 0 && u <= 1 ? t : null;
}

function inside(p: Point2, plane: RoofPlane): boolean {
  const ring = plane.ring.map(plan);
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/** The height (metres) of a sloping plane over a plan point (millimetres): the plane through three corners of its ring that are not in a line. */
function heightOf(plane: RoofPlane): (p: Point2) => number {
  const ring = plane.ring;
  const a = ring[0]!;
  let n = { x: 0, y: 0, z: 0 };
  for (let i = 1; i + 1 < ring.length && Math.abs(n.z) < 1e-6; i++) {
    const u = { x: ring[i]!.x - a.x, y: ring[i]!.y - a.y, z: ring[i]!.z - a.z };
    const v = { x: ring[i + 1]!.x - a.x, y: ring[i + 1]!.y - a.y, z: ring[i + 1]!.z - a.z };
    n = { x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x };
  }
  return (p) => {
    const x = p.x * 10, y = p.y * 10;
    return (a.z - (n.x * (x - a.x) + n.y * (y - a.y)) / n.z) * M;
  };
}
