import { wallRuns, alongRun, type Doc } from "@hearth/model";
/** The architecture a trade reads, as plain facts, from the resolved building: levels, walls (a piece each), their openings, and the spaces. Lengths in millimetres, the engine's unit. */
import { planFrom, type PlanFacts } from "@hearth/engine/services";
import type { Pt, ResolvedBuilding } from "../types";
const mm = (p: Pt): {
  x: number;
  y: number;
} => ({ x: p.x / 10, y: p.y / 10 });
export function buildingPlan(b: ResolvedBuilding): PlanFacts {
  const order = [...b.storeys].sort((a, c) => a.floor - c.floor || (a.id < c.id ? -1 : 1));
  const floorOf = new Map(b.storeys.map((s) => [s.id, s.floor]));
  const outside = new Set(b.outside);
  const levels = order.map((s, i) => ({ id: s.id, name: s.name, elevationMm: s.floor / 10, heightMm: (s.top - s.floor) / 10, order: i }));
  const walls = b.walls.map((w) => ({
    id: w.wall,
    levelId: w.storey,
    a: mm(w.axis[0]),
    b: mm(w.axis[1]),
    thicknessMm: w.thickness / 10,
    heightMm: (w.z1 - w.z0) / 10,
    wallRole: outside.has(w.wall) ? ("external" as const) : w.role === "wall" ? ("internal" as const) : ("partition" as const),
    name: b.names[`walls.${w.wall}`],
  }));
  const along = (axis: [
    Pt,
    Pt
  ], p: Pt): number => {
    const dx = axis[1].x - axis[0].x, dy = axis[1].y - axis[0].y;
    const len = Math.hypot(dx, dy) || 1;
    return ((p.x - axis[0].x) * dx + (p.y - axis[0].y) * dy) / len;
  };
  const openings = b.walls.flatMap((w) => w.openings.map((o) => {
    const start = Math.min(along(w.axis, o.a), along(w.axis, o.b)), end = Math.max(along(w.axis, o.a), along(w.axis, o.b));
    return { id: o.id, kind: o.kind, levelId: w.storey, wallId: w.wall, offsetMm: start / 10, widthMm: (end - start) / 10, heightMm: (o.head - o.sill) / 10, sillHeightMm: (o.sill - (floorOf.get(w.storey) ?? 0)) / 10, name: b.names[`openings.${o.id}`] };
  }));
  const labelOf = new Map(b.labels.map((l) => [l.space, l]));
  const rooms = b.rooms.filter((r) => r.part === "own").map((r) => {
    const label = labelOf.get(r.space);
    const use = !label || label.use === "unassigned" || label.use === "outdoor" ? "other" : label.use;
    return { id: r.space, levelId: r.storey, name: label?.name || undefined, roomType: use, polygon: r.ring.map(mm), holes: r.holes.map((h) => h.map(mm)), tags: label?.intent === "open-to-sky" ? ["envelope:open-to-sky"] : [] };
  });
  return planFrom({ levels, walls, openings, rooms });
}
const wholePlans = new WeakMap<ResolvedBuilding, WeakMap<Doc, PlanFacts>>();
/** Whole straight walls for trade calculations: a T-junction does not break a wall's usable run. */
export function wholeWallPlan(b: ResolvedBuilding, doc: Doc): PlanFacts {
  // Four products of one compile ask for it: the placements, the electrical analyses, the heating analyses and the walk of the runs. Its walls and rooms are settled before any of them.
  const held = wholePlans.get(b)?.get(doc);
  if (held) return held;
  const made = wholeWallPlanOf(b, doc);
  (wholePlans.get(b) ?? wholePlans.set(b, new WeakMap()).get(b)!).set(doc, made);
  return made;
}
function wholeWallPlanOf(b: ResolvedBuilding, doc: Doc): PlanFacts {
  const plan = buildingPlan(b), runs = wallRuns(doc, "support"), wallOf = new Map(b.walls.map(w => [w.wall, w]));
  return planFrom({
    ...plan, walls: [...runs.runs.values()].flatMap(r => {
      const pieces = r.pieces.map(p => wallOf.get(p.id)).filter((w): w is NonNullable<typeof w> => !!w);
      if (!pieces.length)
        return [];
      return [{ id: r.id, levelId: r.storey, a: mm(doc.nodes[r.a]!.at), b: mm(doc.nodes[r.b]!.at), thicknessMm: pieces[0]!.thickness / 10, wallRole: plan.wall(r.id)?.wallRole ?? "internal", heightMm: Math.min(...pieces.map(w => (w.z1 - w.z0) / 10)) }];
    }), openings: Object.values(doc.openings).map(o => {
      const run = runs.of.get(o.wall)!, piece = run.pieces.find(p => p.id === o.wall)!;
      return { id: o.id, kind: o.kind, levelId: run.storey, wallId: run.id, offsetMm: alongRun(run, o.wall, piece.reversed ? o.to : o.from) / 10, widthMm: (o.to - o.from) / 10, heightMm: (o.head - o.sill) / 10, sillHeightMm: o.sill / 10 };
    })
  });
}
