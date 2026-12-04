/**
 * What a roof of the walkthrough is made of, whichever way its shape was found (the old house's roof, or the compiler's building): the four surfaces it is drawn in, the flat roof with its
 * parapet, a roof's edge with its fascia and gutter, and the downpipes. One place for them, so a roof drawn from the building and one drawn from the old house are the same roof.
 */
import type { Point2 } from "@/core/geometry/points";
import type { ExploreBuildContext } from "../contracts";
import { addBox, addCylinder, addHorizontal, addPlate, planAt, vadd, vnorm, vscale, vsub, type Pieces, type Surf, type V3 } from "./mesh";

export interface RoofSurfs {
  /** The roof's covering, with the finish the person chose. */
  cover: Surf;
  /** The slab under it: underside, edges, the closing of the attic. */
  core: Surf;
  fascia: Surf;
  metal: Surf;
}

/** The slab under a roof's surface, metres. */
export const ROOF_CORE_M = 0.25;

export function roofSurfs(ctx: ExploreBuildContext, pieces: Pieces, roofId: string): RoofSurfs {
  const finish = ctx.finishes.surface(roofId, "covering").at(-1)!;
  const spec = { elementId: roofId, levelId: ctx.level.id, layer: "roof" as const, castShadow: true, receiveShadow: true };
  return {
    cover: pieces.surf({ ...spec, surface: "covering", material: { look: finish.materialId, color: finish.color } }),
    core: pieces.surf({ ...spec, material: { look: "wall-core" } }),
    fascia: pieces.surf({ ...spec, material: { look: "skirting", color: "#ede9e1" } }),
    metal: pieces.surf({ ...spec, material: { look: "frame-aluminium" } }),
  };
}

/** A flat roof: a slab on the walls, its covering, and a parapet with a metal cap round the outline. `elevationMm` is the top of the walls. */
export function addFlatRoof(s: RoofSurfs, polygon: readonly Point2[], holes: readonly (readonly Point2[])[], elevationMm: number): void {
  const y = elevationMm * 0.001 - 0.002;
  addPlate(s.core, polygon, holes, y, y + ROOF_CORE_M);
  addHorizontal(s.cover, polygon, holes, y + 0.252, 1);
  for (let i = 0; i < polygon.length; i++) {
    const a = planAt(polygon[i]!, y + 0.34);
    const b = planAt(polygon[(i + 1) % polygon.length]!, y + 0.34);
    edgeBox(s.core, a, b, 0.14, 0.18);
    edgeBox(s.metal, vadd(a, [0, 0.075, 0]), vadd(b, [0, 0.075, 0]), 0.018, 0.22);
  }
}

/**
 * One edge of a pitched roof, `a` to `b` along the top of its surface with `out` pointing away from the roof: the slab's edge, a fascia board over it and, where the edge runs level, a gutter
 * hung from it. Returns the gutter's two ends, to find the downpipes by, or null where there is no gutter.
 */
export function roofEdge(s: RoofSurfs, a: V3, b: V3, out: V3): { a: V3; b: V3 } | null {
  s.core.oriented(a, b, vadd(b, [0, -ROOF_CORE_M, 0]), vadd(a, [0, -ROOF_CORE_M, 0]), out);
  edgeBox(s.fascia, vadd(a, [0, -0.125, 0]), vadd(b, [0, -0.125, 0]), 0.25, 0.028, true);
  if (Math.abs(a[1] - b[1]) >= 0.002) return null;
  const ga = vadd(a, vadd(vscale(out, 0.09), [0, -0.09, 0]));
  const gb = vadd(b, vadd(vscale(out, 0.09), [0, -0.09, 0]));
  gutter(s.metal, ga, gb, out);
  return { a: ga, b: gb };
}

const keyPoint = (p: V3): string => p.map((x) => x.toFixed(5)).join(",");

/**
 * A downpipe at the end of each run of gutter, every other one. (Subdivision splits an eave into several edges: only the end of a whole run needs one.) Where the gutter hangs out over the
 * wall (a roof that overhangs it), `toWall` says where on the wall the pipe comes down (a point in plan, metres), and it is brought back to it by an elbow at 45 degrees under the eave.
 */
export function addDownpipes(s: RoofSurfs, eaves: readonly { a: V3; b: V3 }[], ground: number, toWall?: (p: V3) => [number, number] | null): void {
  const endpoints = new Map<string, { p: V3; count: number }>();
  for (const edge of eaves) {
    for (const p of [edge.a, edge.b]) {
      const key = keyPoint(p);
      const seen = endpoints.get(key);
      if (seen) seen.count++;
      else endpoints.set(key, { p, count: 1 });
    }
  }
  let end = 0;
  for (const { p, count } of endpoints.values()) {
    if (count !== 1) continue;
    if (end++ % 2 !== 0) continue;
    const wall = toWall?.(p);
    const run = wall ? Math.hypot(wall[0] - p[0], wall[1] - p[2]) : 0;
    if (!wall || run < 0.05) {
      addCylinder(s.metal, p, [p[0], ground + 0.12, p[2]], 0.035, 0.035, 8);
      continue;
    }
    // down the wall: the elbow runs back to it at 45 degrees, then straight down
    const elbow: V3 = [wall[0], p[1] - run, wall[1]];
    addCylinder(s.metal, p, elbow, 0.035, 0.035, 8);
    addCylinder(s.metal, elbow, [wall[0], ground + 0.12, wall[1]], 0.035, 0.035, 8);
  }
}

export function edgeBox(surf: Surf, a: V3, b: V3, height: number, width: number, vertical = false): void {
  const delta = vsub(b, a);
  const length = Math.hypot(...delta);
  const along = vnorm(delta);
  const side = vnorm([-along[2], 0, along[0]]);
  const up: V3 = vertical ? [0, 1, 0] : vnorm([-along[1] * along[0], 1 - along[1] ** 2, -along[1] * along[2]]);
  addBox(surf, vscale(vadd(a, b), 0.5), [length, height, width], along, up, side);
}

function gutter(surf: Surf, a: V3, b: V3, out: V3): void {
  // Open, half-round trough with a 3 mm metal wall, eight profile segments.
  const at = (p: V3, angle: number, radius: number): V3 => vadd(p, vadd(vscale(out, Math.cos(angle) * radius), [0, -Math.sin(angle) * radius, 0]));
  for (let i = 0; i < 8; i++) {
    const t0 = (i * Math.PI) / 8;
    const t1 = ((i + 1) * Math.PI) / 8;
    const mid = (t0 + t1) / 2;
    const normal = vadd(vscale(out, Math.cos(mid)), [0, -Math.sin(mid), 0]);
    surf.oriented(at(a, t0, 0.065), at(b, t0, 0.065), at(b, t1, 0.065), at(a, t1, 0.065), normal);
    surf.oriented(at(a, t0, 0.062), at(b, t0, 0.062), at(b, t1, 0.062), at(a, t1, 0.062), vscale(normal, -1));
    const along = vnorm(vsub(b, a));
    for (const [p, sign] of [[a, -1], [b, 1]] as const) surf.oriented(at(p, t0, 0.065), at(p, t1, 0.065), at(p, t1, 0.062), at(p, t0, 0.062), vscale(along, sign));
  }
  for (const angle of [0, Math.PI]) surf.oriented(at(a, angle, 0.065), at(b, angle, 0.065), at(b, angle, 0.062), at(a, angle, 0.062), [0, 1, 0]);
}
