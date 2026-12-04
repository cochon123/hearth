import { describe, expect, it } from "vitest";
import { commit, type History } from "@hearth/model";
import { analyzeFraming, floorSpans, roofSpans, stairOpenings, lateralBracing } from "@hearth/engine/src/core/structure/framing";
import { beamSupportGaps, analyzeStructure, structureFloorSpans, structureRoofSpans, structureStairOpenings, structureLateralBracing, structureRoofEdgeSupport } from "@hearth/engine/structure";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import { compile, compileFull, compileIncremental, canonicalText, buildingDigest, structureFacts, resolveStructure } from "./index";
import { loadHouse, structureHouse, furnishedHouse } from "./testing";

it("keeps the existing algorithms byte-identical when fed the existing indexed facts", () => {
  const house = createSampleHouse("2026-01-01T00:00:00.000Z"), old = analyzeFraming(house), current = analyzeStructure(old.ctx);
  expect([...current.bearingWallIds]).toEqual([...old.bearingWallIds]);
  expect(current.requirements).toEqual(old.requirements);
  for (const s of old.ctx.levels) expect(structureFloorSpans(current, s.id)).toEqual(floorSpans(house, s.id, old));
  expect(structureRoofSpans(current)).toEqual(roofSpans(house, old));
  expect(structureStairOpenings(current)).toEqual(stairOpenings(house, old));
  expect(structureLateralBracing(current)).toEqual(lateralBracing(house, old));
});

describe("structure as a building product", () => {
  for (const name of ["slice", "courtyard", "void"] as const) it(`${name}: deterministic integer facts, measured supports, actual openings`, () => {
    const doc = loadHouse(name).head, b = compile(doc), p = b.structure;
    expect(canonicalText(compile(doc))).toBe(canonicalText(b));
    expect(() => buildingDigest(b)).not.toThrow();
    expect(b.bearing).toEqual(p.bearing.map((v) => v.wall).sort());
    expect(p.id).toBe("structure/building");
    expect(p.spans.length).toBeGreaterThan(0);
    for (const span of p.spans) {
      expect(span.span).toBeGreaterThanOrEqual(0);
      expect(span.ok).toBe(span.span <= span.limit);
      expect(span.source.length).toBeGreaterThan(0);
    }
    for (const opening of p.openings) {
      expect(b.floors.some((f) => f.storey === opening.storey && f.openings.some((o) => canonicalText(o.ring) === canonicalText(opening.ring)))).toBe(true);
      expect(opening.edges.length).toBe(opening.ring.length);
    }
  });

  it("measures member gaps and records sizing inputs without treating estimates as strength proofs", () => {
    const b = compile(structureHouse().head);
    expect(b.structure.method).toBe("engine-concept-v1");
    expect(b.structure.beams).toHaveLength(b.beams.length);
    for (const v of b.structure.beams) {
      expect(v.span).toBeLessThanOrEqual(v.length);
      expect(v.minimumDepth).toBeGreaterThan(0);
      expect(v.tag).toMatch(/^B\d+$/);
    }
    expect(b.structure.posts).toHaveLength(b.posts.length);
  });

  it("reuses the whole analysis for a furnishing change", () => {
    const history = furnishedHouse(), prev = compileFull(history.head);
    const changed = commit(history, { id: "move", at: "2026-11-16T12:00:00.000Z", author: { person: "t" }, ops: [{ op: "furnishing.set", id: "f_sofa", at: { x: 16000, y: 59000 } }] } as never);
    if (!changed.ok) throw new Error(JSON.stringify(changed.reasons));
    const next = compileIncremental(prev, changed.history.head, changed.entry.patch);
    expect(next.building.structure).toBe(prev.building.structure);
    expect(next.changed.has("structure/building")).toBe(false);
    expect(canonicalText(next.building)).toBe(canonicalText(compile(changed.history.head)));
  });
});

it("keeps a continuous bearing member across a T-junction, and exposes measured header seats", () => {
  const b = compile(structureHouse().head);
  expect(b.bearing).toContain("g_mid");
  expect(b.bearing).toContain("t02.wall.3");
  for (const h of b.structure.lintels) {
    expect(h.measuredBearing.a).toBeGreaterThanOrEqual(0);
    expect(h.measuredBearing.b).toBeGreaterThanOrEqual(0);
    expect(h.measuredBearing.a).toBeLessThanOrEqual(h.bearing);
    expect(h.measuredBearing.b).toBeLessThanOrEqual(h.bearing);
  }
  for (const p of b.structure.posts) expect(p.support.kind).toBe("ground");
});

it("keeps a flat roof courtyard out of the load and includes its unsupported inner edges", () => {
  const b = structuredClone(compile(loadHouse("courtyard").head));
  const roof = b.roofs[0]!;
  const outer = [{ x: 0, y: 0 }, { x: 100000, y: 0 }, { x: 100000, y: 100000 }, { x: 0, y: 100000 }];
  const hole = [{ x: 40000, y: 40000 }, { x: 40000, y: 60000 }, { x: 60000, y: 60000 }, { x: 60000, y: 40000 }];
  roof.planes = [{ kind: "flat", ring: outer.map((p) => ({ ...p, z: roof.eave })), holes: [hole.map((p) => ({ ...p, z: roof.eave }))] }];
  const ctx = structureFacts(b);
  const projected = ctx.roofs.get(roof.storey)![0]!;
  expect(projected.holes).toEqual([hole.map((p) => ({ x: p.x / 10, y: p.y / 10 }))]);
  ctx.walls = new Map([[roof.storey, outer.map((a, i) => ({ id: `edge-${i}`, levelId: roof.storey, a: { x: a.x / 10, y: a.y / 10 }, b: { x: outer[(i + 1) % 4]!.x / 10, y: outer[(i + 1) % 4]!.y / 10 }, thicknessMm: 200, wallRole: "external" as const, isLoadBearing: true }))]]);
  ctx.beams = new Map(); ctx.posts = new Map();
  const edge = structureRoofEdgeSupport(analyzeStructure(ctx)).find((v) => v.roofId === projected.id)!;
  expect(edge.worst?.unsupportedMm).toBe(2000);
  expect(edge.worst?.a.x).toBeGreaterThanOrEqual(4000);
  expect(edge.worst?.a.x).toBeLessThanOrEqual(6000);
});

it("keeps roof member spans on the covered core while resolving physical eaves for edge support", () => {
  const h = loadHouse("slice"), roof = Object.values(h.head.roofs)[0]!;
  const moved = commit(h, { id: "eaves", at: "2026-11-16T12:00:00.000Z", author: { person: "t" }, ops: [{ op: "roof.set", id: roof.id, storey: roof.storey, form: roof.form, pitch: roof.pitch, overhang: roof.overhang + 5000 }] } as never);
  if (!moved.ok) throw new Error(JSON.stringify(moved.reasons));
  const a = compile(h.head), b = compile(moved.history.head);
  expect(a.roofs[0]!.coverage).toEqual(b.roofs[0]!.coverage);
  expect(a.roofs[0]!.planes).not.toEqual(b.roofs[0]!.planes);
  expect(a.structure.spans.filter((v) => v.kind === "roof")).toEqual(b.structure.spans.filter((v) => v.kind === "roof"));
  const facts = structureFacts(a);
  expect(facts.roofs.get(roof.storey)?.[0]?.polygon).not.toEqual(facts.roofSpanAreas!.get(roof.storey)?.[0]?.polygon);
});

it("derives bearing without trusting claimed flags or a precomputed bearing list", () => {
  const building = compile(structureHouse().head);
  expect(building.bearing).toContain("g_mid"); // a measured beam seat loads it
  expect(building.bearing).not.toContain("g_hall"); // a claim cannot make it carry load
  for (const claim of [true, false]) {
    const claimed = structuredClone(building);
    claimed.bearing = claim ? claimed.walls.map((w) => w.wall) : [];
    claimed.walls = claimed.walls.map((w) => ({ ...w, isLoadBearing: claim }));
    expect(canonicalText(resolveStructure(claimed))).toBe(canonicalText(building.structure));
  }
});

const mm = (n: number) => n * 10;
const p = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
function edit(h: History, id: string, ops: unknown[]) {
  const r = commit(h, { id, at: "2026-11-16T12:00:00.000Z", author: { person: "review" }, ops } as never);
  if (!r.ok) throw new Error(JSON.stringify(r.reasons));
  return r;
}

describe("accepted structural review regressions", () => {
  it("dropped-beam-seat", () => {
    const h = structureHouse(), before = compileFull(h.head);
    const r = edit(h, "beam-seat-height", [{ op: "wall.setHeight", id: "g_mid", height: mm(2400) }]);
    const b = compileIncremental(before, r.history.head, r.entry.patch).building;
    expect(canonicalText(b)).toBe(canonicalText(compile(r.history.head)));
    const beam = b.beams.find((v) => v.beam === "b_living")!;
    const wall = b.walls.find((v) => v.wall === "g_mid")!;
    expect(wall.z1).toBe(beam.z0);
    expect(beam.seats.find((s) => s.support === "wall:g_mid")!.length).toBeGreaterThan(0);
    expect(b.bearing).toContain("g_mid");
  });

  it("through-post-upper-beam", () => {
    const r = edit(loadHouse("slice"), "through-post", [
      { op: "post.add", id: "p_through", storey: "s_ground", at: p(3000, 3500), size: mm(140), material: "steel", to: "d_plate" },
      { op: "beam.add", id: "b_upper", storey: "s_upper", a: p(0, 3500), b: p(6000, 3500), width: mm(89), depth: mm(300), material: "lvl", supports: [{ wall: "u_ext_3" }, { wall: "u_mid" }, { post: "p_through" }] },
    ]);
    const b = compile(r.history.head), beam = b.beams.find((v) => v.beam === "b_upper")!;
    expect(b.posts[0]!.z1).toBe(beam.z1);
    expect(beam.seats.some((s) => s.support === "post:p_through" && s.end === "along")).toBe(true);
    const ctx = structureFacts(b), a = analyzeStructure(ctx);
    const walls = (ctx.walls.get(beam.storey) ?? []).filter((w) => a.bearingWallIds.has(w.id));
    const posts = [...ctx.posts.values()].flat().filter((v) => v.id === "p_through");
    const expected = beamSupportGaps({ a: { x: beam.a.x / 10, y: beam.a.y / 10 }, b: { x: beam.b.x / 10, y: beam.b.y / 10 } }, walls, posts);
    expect(expected.longest).toBe(3000);
    expect(b.structure.beams.find((v) => v.beam === "b_upper")!.span).toBe(mm(expected.longest));
  });

  it("lintel-at-tee", () => {
    const r = edit(structureHouse(), "header-at-tee", [
      { op: "opening.add", id: "o_at_tee", wall: "g_mid", kind: "window", style: "fixed", from: mm(2780), to: mm(4180), sill: mm(900), head: mm(2100), lintel: { material: "lvl", depth: mm(200), bearing: mm(90) } },
    ]);
    const b = compile(r.history.head), h = b.structure.lintels.find((v) => v.opening === "o_at_tee")!;
    expect(structureFacts(b).wallGroups!.get("g_mid")!.length).toBeGreaterThan(1);
    expect(h.measuredBearing.b).toBe(mm(90));
    expect(h.b.y).toBe(mm(4270));
  });

});

it("keeps a beam-seat wall out of floor-plane supports, and ignores a seat below the beam", () => {
  const h = structureHouse(), r = edit(h, "low-seat", [{ op: "wall.setHeight", id: "g_mid", height: mm(2400) }]);
  const b = compile(r.history.head), ctx = structureFacts(b), a = analyzeStructure(ctx);
  const low = ctx.walls.get("s_ground")!.find((w) => w.id === "g_mid")!;
  expect(low.reachesPlane).toBe(false);
  expect(a.bearingWallIds.has(low.id)).toBe(true);
  const walls = new Map(ctx.walls);
  walls.set("s_ground", walls.get("s_ground")!.filter((w) => w.id !== low.id));
  expect(structureFloorSpans(a, "s_ground")).toEqual(structureFloorSpans({ ...a, ctx: { ...ctx, walls } }, "s_ground"));
  const gap = edit(h, "below-seat", [{ op: "wall.setHeight", id: "g_mid", height: mm(2300) }]);
  expect(compile(gap.history.head).bearing).not.toContain("g_mid");
});

it("does not count a through-post that stops below the upper beam", () => {
  const r = edit(loadHouse("slice"), "short-through-post", [
    { op: "post.add", id: "p_short", storey: "s_ground", at: p(3000, 3500), size: mm(140), material: "steel", to: "d_upper" },
    { op: "beam.add", id: "b_upper", storey: "s_upper", a: p(0, 3500), b: p(6000, 3500), width: mm(89), depth: mm(300), material: "lvl", supports: [{ wall: "u_ext_3" }, { wall: "u_mid" }] },
  ]);
  const b = compile(r.history.head);
  expect(b.posts[0]!.z1).toBeLessThan(b.beams[0]!.z0);
  expect(b.structure.beams.find((v) => v.beam === "b_upper")!.span).toBe(mm(6000));
});

for (const [id, sill, head, available] of [
  ["beside-header", 900, 2200, 60],
  ["over-header-seat", 2200, 2400, 90],
  ["below-header-seat", 900, 1900, 90],
] as const) it(`measures a neighbouring opening across a reversed T-split run: ${id}`, () => {
  const r = edit(structureHouse(), "header-at-tee", [
    { op: "opening.add", id: "o_at_tee", wall: "g_mid", kind: "window", style: "fixed", from: mm(2780), to: mm(4180), sill: mm(900), head: mm(2100), lintel: { material: "lvl", depth: mm(200), bearing: mm(90) } },
  ]);
  const before = compile(r.history.head), group = structureFacts(before).wallGroups!.get("g_mid")!;
  const next = before.walls.find((w) => group.includes(w.wall) && w.wall !== "g_mid")!;
  const origin = before.walls.find((w) => w.wall === "g_mid")!.openings.find((o) => o.id === "o_at_tee")!.b;
  const nearA = Math.hypot(next.axis[0].x - origin.x, next.axis[0].y - origin.y) < Math.hypot(next.axis[1].x - origin.x, next.axis[1].y - origin.y);
  const length = Math.hypot(next.axis[1].x - next.axis[0].x, next.axis[1].y - next.axis[0].y);
  const changed = edit(r.history, id, [
    { op: "opening.add", id: "o_neighbour", wall: next.wall, kind: "window", style: "fixed", from: nearA ? mm(40) : length - mm(400), to: nearA ? mm(400) : length - mm(40), sill: mm(sill), head: mm(head) },
  ]);
  const result = compileIncremental(compileFull(r.history.head), changed.history.head, changed.entry.patch).building;
  expect(canonicalText(result)).toBe(canonicalText(compile(changed.history.head)));
  const header = result.structure.lintels.find((h) => h.opening === "o_at_tee")!;
  expect(header.measuredBearing.b).toBe(mm(available));
  expect(header.b.y).toBe(mm(4180 + available));
  const reversed = structuredClone(result), wall = reversed.walls.find((w) => w.wall === next.wall)!;
  wall.axis.reverse(); wall.nodes.reverse();
  expect(resolveStructure(reversed).lintels).toEqual(result.structure.lintels);
});
