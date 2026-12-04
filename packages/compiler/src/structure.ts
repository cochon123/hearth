/** Structural analysis is a product of the resolved building. The engine owns the algorithms. */
import { analyzeStructure, postSupportBelow, structureFloorSpans, structureRoofSpans, structureStairOpenings, structureRoofEdgeSupport, structureLateralBracing, structureLoadPath, storeysAboveCtx, beamSupportGaps, minBeamDepthMm, minPostSizeMm, absoluteMaxBeamSpanMm, minLintelDepthMm, LINTEL_REQUIRED_OVER_MM, LINTEL_MIN_BEARING_MM, MAX_CEILING_JOIST_SPAN_MM, type StructureContext } from "@hearth/engine/structure";
import { spanSection, type SpanSection } from "./span-sizing";
import { unionRings } from "./geom";
import { memberTags } from "./tags";
import type { Product, Pt, ResolvedBuilding, Ring } from "./types";

export interface StructuralFact { id: string; source: string[] }
export interface StructuralSpan extends StructuralFact {
  storey: string; region: string; kind: "floor" | "roof"; axis: "x" | "y"; load: "floor" | "roof";
  from: Pt; to: Pt; span: number; limit: number; overrun: number; ok: boolean; section: SpanSection;
}
export interface StructuralBearing extends StructuralFact { wall: string; storey: string; reason: "external" | "stacked" | "span" | "support"; detail: string }
export interface StructuralLintel extends StructuralFact {
  opening: string; wall: string; storey: string; tag: string; a: Pt; b: Pt;
  width: number; required: boolean; material: "timber" | "lvl" | "steel" | "concrete" | null;
  depth: number | null; bearing: number; minimumDepth: number; measuredBearing: { a: number; b: number }; z0: number; z1: number | null;
}
export interface StructuralBeam extends StructuralFact { beam: string; storey: string; tag: string; span: number; length: number; marks: number[]; longestAt: [number, number]; carries: "floor" | "roof"; minimumDepth: number | null; maximumSpan: number | null }
export interface StructuralPost extends StructuralFact { post: string; storey: string; tag: string; height: number; /** As built: up to the beam it carries (the post's `head`). */ length: number; storeysAbove: number; minimumSize: number | null; support: { kind: "ground" | "post" | "beam" | "wall" | "missing"; id: string | null; storey: string | null } }
export interface StructuralOpening extends StructuralFact { storey: string; supportStorey: string; ring: Ring; edges: { a: Pt; b: Pt; length: number; unsupported: number; unsupportedAt: Pt }[]; unsupportedEdges: number[] }
export interface StructuralBracing extends StructuralFact { storey: string; side: string; walls: string[]; length: number; solid: number; longestPanel: number; bareCorners: string[]; tooOpen: boolean }
export interface StructuralRoofEdge extends StructuralFact { roof: string; storey: string; ok: boolean; unsupported: number; at: Pt | null }
/** Every bearing wall and post above the lowest storey, and how far it is from a support on the storey below (tenths of a millimetre): the load path, as a geometric check and not a calculation. */
export interface StructuralLoadPath extends StructuralFact { element: string; kind: "wall" | "post"; storey: string; unsupported: number | null; length: number; nothingBelow: boolean; supported: boolean }
export interface StructuralStorey { storey: string; above: number; carries: "floor" | "roof"; framed: boolean }
export interface StructureProduct extends Product {
  /** These inherited sizing limits are estimates, not strength/deflection proofs. */
  method: "engine-concept-v1";
  storeys: StructuralStorey[]; bearing: StructuralBearing[]; spans: StructuralSpan[];
  lintels: StructuralLintel[]; beams: StructuralBeam[]; posts: StructuralPost[];
  openings: StructuralOpening[]; roofEdges: StructuralRoofEdge[]; bracing: StructuralBracing[]; loadPaths: StructuralLoadPath[];
}
export const emptyStructure = (): StructureProduct => ({ id: "structure/building", key: "structure/building", source: [], method: "engine-concept-v1", storeys: [], bearing: [], spans: [], lintels: [], beams: [], posts: [], openings: [], roofEdges: [], bracing: [], loadPaths: [] });
const mm = (p: Pt): Pt => ({ x: p.x / 10, y: p.y / 10 });
const tenth = (n: number) => Math.round(n * 10);
const pt = (p: Pt): Pt => ({ x: tenth(p.x), y: tenth(p.y) });
const add = <T>(map: Map<string, T[]>, key: string, value: T) => map.set(key, [...(map.get(key) ?? []), value]);

/** A T junction splits topology, not a continuous collinear wall of the same assembly and height. */
function wallRuns(walls: ResolvedBuilding["walls"], outside: ReadonlySet<string>): Map<string, string[]> {
  const eligible = new Set(walls.map((w) => w.wall));
  const parents = new Map([...eligible].map((id) => [id, id]));
  const root = (id: string): string => { const p = parents.get(id)!; return p === id ? id : root(p); };
  const wallsAt = new Map<string, ResolvedBuilding["walls"]>();
  for (const w of walls) for (const node of w.nodes) add(wallsAt, node, w);
  for (const walls of wallsAt.values()) for (const w of walls) for (const v of walls) {
    if (w.wall >= v.wall || w.type !== v.type || w.z0 !== v.z0 || w.z1 !== v.z1 || outside.has(w.wall) !== outside.has(v.wall)) continue;
    const dx = w.axis[1].x - w.axis[0].x, dy = w.axis[1].y - w.axis[0].y, ex = v.axis[1].x - v.axis[0].x, ey = v.axis[1].y - v.axis[0].y;
    if (Math.abs(dx * ey - dy * ex) > 1e-8 * Math.hypot(dx, dy) * Math.hypot(ex, ey)) continue;
    const a = root(w.wall), c = root(v.wall);
    if (a !== c) parents.set(a > c ? a : c, a > c ? c : a);
  }
  const groups = new Map<string, string[]>();
  for (const id of [...eligible].sort()) add(groups, root(id), id);
  const out = new Map<string, string[]>();
  for (const ids of groups.values()) for (const id of ids) out.set(id, ids);
  return out;
}

/** A projection of resolved facts, not a reconstructed HouseModel. Exported for analysis parity tooling. */
export function structureFacts(b: ResolvedBuilding): StructureContext {
  const ctx: StructureContext = { levels: b.storeys.map((s, order) => ({ id: s.id, name: s.name, elevationMm: s.floor / 10, heightMm: (s.top - s.floor) / 10, order })), walls: new Map(), rooms: new Map(), beams: new Map(), posts: new Map(), roofs: new Map(), roofSpanAreas: new Map(), openings: new Map(), floors: new Map(), floorOpenings: new Map() };
  const outside = new Set(b.outside);
  // The engine's seed flag carries measured beam-seat loads here, never an authored bearing claim.
  const beamBearing = new Set(b.beams.flatMap((beam) => beam.seats.filter((seat) => {
    const wall = seat.support.startsWith("wall:") ? b.walls.find((w) => w.wall === seat.support.slice(5)) : undefined;
    return seat.length > 0 && wall && wall.z0 <= beam.z0 && wall.z1 >= beam.z0;
  }).map((seat) => seat.support.slice(5))));
  for (const s of b.storeys) {
    ctx.floors!.set(s.id, []);
    ctx.roofSpanAreas!.set(s.id, []);
    ctx.floorOpenings!.set(s.id, []);
    const plane = b.storeys.find((q) => q.floor === s.top)?.slabBottom ?? s.top;
    for (const w of b.walls.filter((w) => w.storey === s.id && w.role === "wall" && (w.z1 >= plane || beamBearing.has(w.wall)))) {
      add(ctx.walls, s.id, { id: w.wall, levelId: s.id, a: mm(w.axis[0]), b: mm(w.axis[1]), thicknessMm: w.thickness / 10, wallRole: outside.has(w.wall) ? "external" : "internal", isLoadBearing: beamBearing.has(w.wall), reachesPlane: w.z1 >= plane });
      for (const o of w.openings) add(ctx.openings, w.wall, { id: o.id, wallId: w.wall, offsetMm: Math.hypot(o.a.x - w.axis[0].x, o.a.y - w.axis[0].y) / 10, widthMm: Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) / 10 });
    }
  }
  const eligible = new Set([...ctx.walls.values()].flat().map((w) => w.id));
  ctx.wallGroups = wallRuns(b.walls.filter((w) => eligible.has(w.wall)), outside);
  for (const r of b.rooms) {
    const label = b.labels.find((l) => l.space === r.space);
    add(ctx.rooms, r.storey, { id: r.id, levelId: r.storey, name: label?.name, polygon: r.ring.map(mm), roomType: label?.use === "stair" ? "stair" : "living" });
  }
  for (const f of b.floors) {
    add(ctx.floors!, f.storey, { polygon: f.outer.map(mm), holes: f.holes.map((r) => r.map(mm)) });
    for (const o of f.openings) add(ctx.floorOpenings!, f.storey, { id: `${f.id}/opening/${o.source}`, name: o.kind, polygon: o.ring.map(mm) });
  }
  for (const r of b.roofs) for (const [i, region] of unionRings(r.planes.filter((p) => p.kind !== "unresolved").flatMap((p) => [p.ring, ...p.holes])).entries()) add(ctx.roofs, r.storey, { id: `${r.roof}/${i}`, levelId: r.storey, name: b.names[`roofs.${r.roof}`], polygon: region.outer.map(mm), holes: region.holes.map((h) => h.map(mm)), roofType: r.form === "flat" || r.form === "shed" || r.form === "gable" ? r.form : "hip" });
  for (const r of b.roofs.filter((r) => r.planes.some((p) => p.kind !== "unresolved"))) for (const [i, region] of r.coverage.entries()) add(ctx.roofSpanAreas!, r.storey, { id: `${r.roof}/${i}`, levelId: r.storey, name: b.names[`roofs.${r.roof}`], polygon: region.outer.map(mm), holes: region.holes.map((h) => h.map(mm)), roofType: r.form === "flat" || r.form === "shed" || r.form === "gable" ? r.form : "hip" });
  for (const v of b.beams) add(ctx.beams, v.storey, { id: v.beam, levelId: v.storey, a: mm(v.a), b: mm(v.b), widthMm: v.width / 10 });
  for (const v of b.posts) add(ctx.posts, v.storey, { id: v.post, levelId: v.storey, position: mm(v.at), sizeMm: v.size / 10 });
  // A post that starts below a storey and reaches over its whole height stands on it too: it holds up the storey above, whichever storey it is filed under.
  ctx.passingPosts = new Map();
  for (const v of b.posts) for (const s of b.storeys) if (s.id !== v.storey && v.z0 <= s.floor && v.z1 >= s.top) add(ctx.passingPosts, s.id, { id: v.post, levelId: v.storey, position: mm(v.at), sizeMm: v.size / 10 });
  return ctx;
}

/** All non-local bearing decisions are one atomic product under structure/building. */
export function resolveStructure(b: ResolvedBuilding): StructureProduct {
  const ctx = structureFacts(b), analysis = analyzeStructure(ctx), out = emptyStructure();
  const tags = memberTags(b);
  const fact = (id: string, source: string[]): StructuralFact => ({ id: `structure/${id}`, source });
  const sources = new Set<string>();
  for (const list of [b.walls, b.rooms, b.floors, b.roofs, b.beams, b.posts, b.labels]) for (const p of list) for (const s of p.source) sources.add(s);
  out.source = [...sources].sort();
  for (const s of b.storeys) {
    const above = storeysAboveCtx(ctx, s.id);
    out.storeys.push({ storey: s.id, above, carries: above ? "floor" : "roof", framed: !!ctx.walls.get(s.id)?.length && (above > 0 || !!ctx.roofs.get(s.id)?.length) });
  }
  out.bearing = [...analysis.bearingWallIds].sort().map((wall) => {
    const requirement = analysis.requirementById.get(wall), w = b.walls.find((w) => w.wall === wall)!;
    return { ...fact(`bearing/${wall}`, [`walls/${wall}`]), wall, storey: w.storey, reason: requirement?.reason ?? "support", detail: requirement?.detail ?? "A resolved member or the building's bearing search requires this support." };
  });
  const spans = [...b.storeys.flatMap((s) => structureFloorSpans(analysis, s.id).map((v) => ({ ...v, region: v.roomId, kind: "floor" as const }))), ...structureRoofSpans(analysis).map((v) => ({ ...v, region: v.roofId, kind: "roof" as const }))];
  out.spans = spans.map((v) => ({ ...fact(`span/${v.kind}/${v.region}`, [v.kind === "floor" ? (b.rooms.find((r) => r.id === v.region)?.source[0] ?? v.region) : `roofs/${v.region.slice(0, v.region.lastIndexOf("/"))}`]), storey: v.levelId, region: v.region, kind: v.kind, axis: v.axis, load: v.load, from: pt(v.from), to: pt(v.to), span: tenth(v.spanMm), limit: tenth(v.limitMm), overrun: tenth(v.overrunMm), ok: v.ok,
    // A pitched-roof span is for the whole truss. A common rafter has
    // half the horizontal run, scaled to the plane when framing is laid out.
    section: v.kind === "roof" && v.limitMm > MAX_CEILING_JOIST_SPAN_MM
      ? spanSection(tenth(v.spanMm / 2), tenth(MAX_CEILING_JOIST_SPAN_MM)) : spanSection(tenth(v.spanMm), tenth(v.limitMm)),
  }));
  out.beams = b.beams.map((v) => {
    // Supports are physical contacts at this beam's underside, not members owned by its storey.
    const walls = b.walls.filter((w) => analysis.bearingWallIds.has(w.wall) && w.z0 <= v.z0 && w.z1 >= v.z0).map((w) => ({ a: mm(w.axis[0]), b: mm(w.axis[1]), thicknessMm: w.thickness / 10 }));
    const posts = b.posts.filter((p) => p.z0 <= v.z0 && p.z1 >= v.z0).map((p) => ({ position: mm(p.at) }));
    const gaps = beamSupportGaps({ a: mm(v.a), b: mm(v.b) }, walls, posts);
    const carries = out.storeys.find((s) => s.storey === v.storey)!.carries;
    return { ...fact(`beam/${v.beam}`, v.source), beam: v.beam, storey: v.storey, tag: tags.get(v.id)!, span: tenth(gaps.longest), length: v.length, marks: gaps.marks.map(tenth), longestAt: gaps.longestAt.map(tenth) as [number, number], carries, minimumDepth: v.material === "timber" || v.material === "lvl" || v.material === "steel" || v.material === "concrete" ? tenth(minBeamDepthMm(v.material, gaps.longest, carries)) : null, maximumSpan: v.material === "timber" || v.material === "lvl" || v.material === "steel" ? tenth(absoluteMaxBeamSpanMm(v.material)) : null };
  });
  out.posts = b.posts.map((v) => {
    const above = storeysAboveCtx(ctx, v.storey), height = v.z1 - v.z0;
    return { ...fact(`post/${v.post}`, v.source), post: v.post, storey: v.storey, tag: tags.get(v.id)!, height, length: v.head - v.z0, storeysAbove: above, support: postSupportBelow(ctx, analysis.bearingWallIds, { id: v.post, levelId: v.storey, position: mm(v.at), sizeMm: v.size / 10 }), minimumSize: v.material === "timber" || v.material === "steel" ? tenth(minPostSizeMm(v.material, height / 10, above)) : null };
  });
  const runs = wallRuns(b.walls.filter((w) => w.role === "wall"), new Set(b.outside));
  const wallById = new Map(b.walls.map((w) => [w.wall, w]));
  const types = new Map<string, string>();
  const openings = b.storeys.flatMap((s) => b.walls.filter((w) => w.storey === s.id).sort((a, c) => (a.wall < c.wall ? -1 : a.wall > c.wall ? 1 : 0)).flatMap((w) => w.openings.map((o) => ({ o, w }))));
  for (const sized of [true, false]) for (const { o, w } of openings) {
    const width = Math.round(Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y));
    const required = analysis.bearingWallIds.has(w.wall) && width > tenth(LINTEL_REQUIRED_OVER_MM);
    if (!!o.lintel !== sized || (!o.lintel && !required)) continue;
    const header = o.lintel;
    const key = header ? [header.material, header.depth, header.bearing, width].join("|") : `unsized|${width}`;
    if (!types.has(key)) types.set(key, `H${types.size + 1}`);
    const bearing = header?.bearing ?? tenth(LINTEL_MIN_BEARING_MM);
    const len = Math.hypot(w.axis[1].x - w.axis[0].x, w.axis[1].y - w.axis[0].y), ux = (w.axis[1].x - w.axis[0].x) / len, uy = (w.axis[1].y - w.axis[0].y) / len;
    const along = (p: Pt) => (p.x - w.axis[0].x) * ux + (p.y - w.axis[0].y) * uy;
    const from = along(o.a), to = from + width;
    const run = (runs.get(w.wall) ?? [w.wall]).map((id) => wallById.get(id)!);
    const ends = run.flatMap((wall) => wall.axis.map(along));
    let left = from - Math.min(...ends), right = Math.max(...ends) - to;
    for (const other of run.flatMap((wall) => wall.openings)) {
      if (other.id === o.id || other.sill > o.head || other.head < o.head) continue;
      const ends = [along(other.a), along(other.b)], start = Math.min(...ends), end = Math.max(...ends);
      if (start < from) left = Math.min(left, Math.max(0, from - end));
      if (end > to) right = Math.min(right, Math.max(0, start - to));
    }
    const measured = { a: Math.round(Math.max(0, Math.min(left, bearing))), b: Math.round(Math.max(0, Math.min(right, bearing))) };
    const at = (distance: number): Pt => ({ x: Math.round(w.axis[0].x + ux * distance), y: Math.round(w.axis[0].y + uy * distance) });
    out.lintels.push({ ...fact(`lintel/${o.id}`, [`openings/${o.id}`, ...run.map((wall) => `walls/${wall.wall}`)]), opening: o.id, wall: w.wall, storey: w.storey, tag: types.get(key)!, a: at(from - measured.a), b: at(to + measured.b), width, required, material: header?.material ?? null, depth: header?.depth ?? null, bearing, measuredBearing: measured, z0: o.head, z1: header ? o.head + header.depth : null, minimumDepth: tenth(minLintelDepthMm(header?.material ?? "lvl", width / 10)) });
  }
  out.openings = structureStairOpenings(analysis).map((v) => ({ ...fact(`opening/${v.roomId}`, [v.roomId.slice(v.roomId.indexOf("/opening/") + 9)]), storey: v.levelId, supportStorey: v.supportLevelId, ring: ctx.floorOpenings!.get(v.levelId)!.find((r) => r.id === v.roomId)!.polygon.map(pt), edges: v.edges.map((e) => ({ a: pt(e.a), b: pt(e.b), length: tenth(e.lengthMm), unsupported: tenth(e.unsupportedMm), unsupportedAt: pt(e.unsupportedAt) })), unsupportedEdges: v.unsupportedEdges.map((e) => e.edgeIndex) }));
  out.roofEdges = structureRoofEdgeSupport(analysis).map((v) => ({ ...fact(`roof-edge/${v.roofId}`, [`roofs/${v.roofId.slice(0, v.roofId.lastIndexOf("/"))}`]), roof: v.roofId, storey: v.levelId, ok: v.ok, unsupported: tenth(v.worst?.unsupportedMm ?? 0), at: v.worst ? pt(v.worst.unsupportedAt) : null }));
  out.bracing = structureLateralBracing(analysis).map((v) => ({ ...fact(`bracing/${v.levelId}/${v.side}/${[...v.wallIds].sort().join("+")}`, v.wallIds.map((id) => `walls/${id}`)), storey: v.levelId, side: v.side, walls: [...v.wallIds].sort(), length: tenth(v.lengthMm), solid: tenth(v.solidMm), longestPanel: tenth(v.longestPanelMm), bareCorners: v.bareCorners, tooOpen: v.tooOpen }));
  out.loadPaths = structureLoadPath(ctx, analysis.bearingWallIds).map((v) => ({ ...fact(`loadpath/${v.kind}/${v.id}`, [`${v.kind === "wall" ? "walls" : "posts"}/${v.id}`]), element: v.id, kind: v.kind, storey: v.levelId, unsupported: v.unsupportedMm === null ? null : tenth(v.unsupportedMm), length: tenth(v.lengthMm), nothingBelow: v.nothingBelow, supported: v.supported }));
  for (const list of [out.bearing, out.spans, out.lintels, out.beams, out.posts, out.openings, out.roofEdges, out.bracing, out.loadPaths]) list.sort((a, c) => a.id < c.id ? -1 : a.id > c.id ? 1 : 0);
  return out;
}
