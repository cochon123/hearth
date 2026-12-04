/**
 * Wall runs (a wall as a person sees it, found and not stored) and the span rule (a wall that shortens a floor that would reach too far bears, found and not stored).
 */
import { describe, expect, it } from "vitest";
import { isDoor, isWall } from "@hearth/engine/src/core/model/guards";
import { MAX_JOIST_SPAN_MM, maxRoofSpanMm } from "@hearth/engine/src/core/structure/sizing";
import { bearingWalls, facesOf, outsideWalls } from "./index";
import { SPAN_LIMITS, spans } from "./span";
import { wallRuns, alongRun } from "./runs";
import { toEngine, STAMP } from "./adapter";
import { must, outline, setup, studio } from "./slice/lab";
import { createHistory } from "./history";
import { emptyDoc } from "./document";
import { buildSlice, mm, P, tx } from "./slice/house";

const outsideOf = (doc: Parameters<typeof facesOf>[0]): Set<string> => new Set(Object.keys(doc.storeys).flatMap((s) => [...facesOf(doc, s as never).exterior]));

describe("wall runs", () => {
  it("a wall cut by a T is two pieces to the model and one wall to everything that reads a whole wall; the stem is its own", () => {
    let h = studio(8000, 5000);
    h = must(h, tx("t", [{ op: "wall.add", id: "stem" as never, storey: "s0" as never, a: { at: P(4000, 0) }, b: { at: P(4000, 5000) }, type: "wt" as never }]));
    const { runs, of } = wallRuns(h.head);
    // the four outside walls and the stem; the two outside walls cut by the stem are one each
    expect(runs.size).toBe(5);
    const cut = [...runs.values()].find((r) => r.pieces.length === 2)!;
    expect(cut.length).toBe(mm(8000));
    expect(cut.pieces.map((p) => p.from)).toEqual([0, mm(4000)]);
    expect(of.get("stem" as never)!.pieces).toHaveLength(1);
    // the run keeps the id of its first piece
    expect(cut.id).toBe(cut.pieces.map((p) => p.id).sort()[0]);
  });

  it("is found again after the wall is healed: a run is what healing every straight corner would make", () => {
    let h = studio(8000, 5000);
    h = must(h, tx("t", [{ op: "wall.add", id: "stem" as never, storey: "s0" as never, a: { at: P(4000, 0) }, b: { at: P(4000, 5000) }, type: "wt" as never }]));
    const before = wallRuns(h.head).runs.size;
    const healed = must(h, tx("h", [{ op: "wall.remove", id: "stem" as never }]));
    expect(wallRuns(healed.head).runs.size).toBe(before - 1);
    expect(Object.keys(healed.head.walls)).toHaveLength(4);
  });

  it("an opening, measured on the run in today's shape, is where it was before the wall was cut", () => {
    let h = studio(8000, 5000);
    h = must(h, tx("o", [{ op: "opening.add", id: "win" as never, wall: "cw0" as never, kind: "window", style: "fixed", from: mm(5000), to: mm(6000), sill: mm(900), head: mm(2100) }]));
    const before = Object.values(toEngine(h.head, { stamp: STAMP }).elements).find((e) => e.id === "win") as unknown as { wallId: string; offsetMm: number };
    h = must(h, tx("t", [{ op: "wall.add", id: "stem" as never, storey: "s0" as never, a: { at: P(4000, 0) }, b: { at: P(4000, 5000) }, type: "wt" as never }]));
    const house = toEngine(h.head, { stamp: STAMP });
    const after = house.elements["win"] as unknown as { wallId: string; offsetMm: number; widthMm: number };
    expect(house.elements[after.wallId]).toBeDefined();
    expect(after.offsetMm).toBe(before.offsetMm);
    expect(after.widthMm).toBe(1000);
    expect(Object.values(house.elements).filter(isWall)).toHaveLength(5);
    expect(Object.values(house.elements).filter(isDoor)).toHaveLength(0);
    const run = wallRuns(h.head).of.get(h.head.openings["win"]!.wall)!;
    expect(alongRun(run, h.head.openings["win"]!.wall, h.head.openings["win"]!.from)).toBe(mm(5000));
  });

  it("two walls of different kinds are not one wall", () => {
    let h = studio(8000, 5000);
    h = must(h, tx("t", [
      { op: "wall.add", id: "a" as never, storey: "s0" as never, a: { at: P(1000, 1000), as: "pa" as never }, b: { at: P(3000, 1000), as: "pb" as never }, type: "wt" as never },
      { op: "wall.add", id: "b" as never, storey: "s0" as never, a: { node: "pb" as never }, b: { at: P(5000, 1000) }, type: "wt" as never, role: { kind: "half", height: mm(900) } },
    ]));
    expect(wallRuns(h.head).of.get("a" as never)!.pieces).toHaveLength(1);
    expect(wallRuns(h.head).of.get("b" as never)!.pieces).toHaveLength(1);
  });
});

describe("the span rule", () => {
  it("has the limits the rest of the product uses", () => {
    expect(SPAN_LIMITS.floor).toBe(MAX_JOIST_SPAN_MM * 10);
    for (const form of ["gable", "hip", "flat", "shed"] as const) expect(SPAN_LIMITS.roof[form]).toBe(maxRoofSpanMm(form) * 10);
  });

  it("a partition between two outside walls bears when it shortens a floor that reaches too far; without the rule it is not found; it shortens the span, and what cannot be mended is still reported", () => {
    const h = buildSlice().history;
    const outside = outsideOf(h.head);
    const without = bearingWalls(h.head, outside, null);
    const withRule = bearingWalls(h.head, outside);
    expect([...without].every((w) => withRule.has(w))).toBe(true);
    const promoted = [...withRule].filter((w) => !without.has(w));
    expect(promoted).toContain("g_mid");
    // every promoted wall is a full wall
    for (const w of promoted) expect(h.head.walls[w]!.role.kind).toBe("wall");
    // the ground floor of the slice house is 9 m by 7 m with one dividing wall to promote: the span is shorter, and still over the limit (the report says so)
    const before = spans(h.head, without).floors.find((f) => f.space === "t02.space.1")!;
    const after = spans(h.head, withRule).floors.find((f) => f.space === "t02.space.1")!;
    expect(after.span).toBeLessThan(before.span);
    expect(after.overrun).toBeLessThan(before.overrun);
    expect(after.ok).toBe(false);
  });

  it("is derived, not stored: the same document gives the same walls, and nothing in the document says so", () => {
    const h = buildSlice().history;
    const a = [...bearingWalls(h.head, outsideOf(h.head))].sort();
    const b = [...bearingWalls(h.head, outsideOf(h.head))].sort();
    expect(a).toEqual(b);
    expect(JSON.stringify(h.head)).not.toMatch(/bearing|promot/i);
  });

  it("never promotes a half wall, however much it would shorten", () => {
    const h = must(buildSlice().history, tx("half", [{ op: "wall.add", id: "halfw" as never, storey: "s_ground" as never, a: { at: P(1500, 500) }, b: { at: P(1500, 6500) }, type: "wt_int" as never, role: { kind: "half", height: mm(900) } }]));
    expect(bearingWalls(h.head, outsideOf(h.head)).has("halfw")).toBe(false);
  });
});

describe("what the review of PR #112 found, each with its reproduction", () => {
  it("1/3. a run is straight as a whole: fifty pieces, each corner bending by under half a millimetre from its neighbours, are not one chord, and an opening stays where it was", () => {
    let h = studio(53000, 5000);
    const ops: unknown[] = [];
    for (let i = 0; i < 50; i++) {
      ops.push({ op: "wall.add", id: `curve${String(i).padStart(2, "0")}`, storey: "s0", a: i === 0 ? { at: P(1000, 1000), as: "cn0" } : { node: `cn${i}` }, b: { at: P(1000 + (i + 1) * 1000, 1000 + 0.4 * (i + 1) ** 2), as: `cn${i + 1}` }, type: "wt" });
    }
    ops.push({ op: "opening.add", id: "cwin", wall: "curve25", kind: "window", style: "fixed", from: mm(200), to: mm(800), sill: mm(900), head: mm(2100) });
    h = must(h, tx("curve", ops as never));
    const runs = wallRuns(h.head);
    // the chain is cut where it leaves the line: more than one run, none of them bowed
    const mine = [...runs.runs.values()].filter((r) => r.pieces.some((p) => p.id.startsWith("curve")));
    expect(mine.length).toBeGreaterThan(5);
    for (const r of mine) {
      const a = h.head.nodes[r.a]!.at;
      const b = h.head.nodes[r.b]!.at;
      const span = Math.hypot(b.x - a.x, b.y - a.y);
      for (const p of r.pieces) {
        const w = h.head.walls[p.id]!;
        for (const n of [w.a, w.b]) {
          const q = h.head.nodes[n]!.at;
          expect(Math.abs((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x)) / span).toBeLessThanOrEqual(5);
        }
      }
    }
    // the window is where the model has it, to within the rounding of the grid
    const house = toEngine(h.head, { stamp: STAMP });
    const win = house.elements["cwin"] as unknown as { wallId: string; offsetMm: number; widthMm: number };
    const wall = house.elements[win.wallId] as unknown as { a: { x: number; y: number }; b: { x: number; y: number } };
    const t = (win.offsetMm + win.widthMm / 2) / Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    const derived = { x: wall.a.x + (wall.b.x - wall.a.x) * t, y: wall.a.y + (wall.b.y - wall.a.y) * t };
    const w = h.head.walls["curve25"]!;
    const a = h.head.nodes[w.a]!.at;
    const b = h.head.nodes[w.b]!.at;
    const o = h.head.openings["cwin"]!;
    const mt = (o.from + o.to) / 2 / Math.hypot(b.x - a.x, b.y - a.y);
    const model = { x: (a.x + (b.x - a.x) * mt) / 10, y: (a.y + (b.y - a.y) * mt) / 10 };
    expect(Math.hypot(model.x - derived.x, model.y - derived.y)).toBeLessThan(1);
  });

  it("2. a wall that is outside along one piece and inside along the next is two walls: a door on the inside piece is not an entrance", () => {
    let h = must(createHistory(emptyDoc("L")), tx("setup", setup));
    h = must(h, tx("outline", outline([P(0, 0), P(8000, 0), P(8000, 4000), P(4000, 4000), P(4000, 8000), P(0, 8000)], "l")));
    // a partition straight on from the re-entrant corner: 4 m inside the house, then 4 m along the outside of the notch
    h = must(h, tx("inner", [{ op: "wall.add", id: "inner" as never, storey: "s0" as never, a: { at: P(0, 4000) }, b: { node: "l3" as never }, type: "wt" as never }]));
    const outside = outsideWalls(h.head);
    const runs = wallRuns(h.head);
    const mixed = [...runs.runs.values()].filter((r) => r.pieces.some((p) => outside.has(p.id)) && r.pieces.some((p) => !outside.has(p.id)));
    expect(mixed).toEqual([]);
    h = must(h, tx("door", [{ op: "opening.add", id: "indoor" as never, wall: "inner" as never, kind: "door", style: "single", from: mm(1000), to: mm(1900), sill: mm(0), head: mm(2100), swing: "left" }]));
    const house = toEngine(h.head, { stamp: STAMP });
    const door = house.elements["indoor"] as unknown as { wallId: string };
    expect((house.elements[door.wallId] as unknown as { wallRole: string }).wallRole).not.toBe("external");
  });

  it("4. a wall shorter than its storey carries nothing above its head: it is not promoted to hold a roof at 2.7 m, and does not shorten the roof's span", () => {
    let b = must(studio(8000, 8000), tx("roof", [{ op: "roof.set", id: "roof" as never, storey: "s0" as never, form: "flat", pitch: 0 as never, overhang: mm(0) }]));
    const before = spans(b.head, bearingWalls(b.head, outsideWalls(b.head)));
    b = must(b, tx("short", [{ op: "wall.add", id: "short" as never, storey: "s0" as never, a: { at: P(0, 4000) }, b: { at: P(8000, 4000) }, type: "wt" as never, height: mm(1000) }]));
    const bear = bearingWalls(b.head, outsideWalls(b.head));
    expect(bear.has("short")).toBe(false);
    const after = spans(b.head, bear);
    expect(after.roofs[0]!.span).toBe(before.roofs[0]!.span);
    expect(after.roofs[0]!.ok).toBe(before.roofs[0]!.ok);
    // a wall as tall as its storey is promoted, and does shorten it
    const full = must(must(studio(8000, 8000), tx("roof", [{ op: "roof.set", id: "roof" as never, storey: "s0" as never, form: "flat", pitch: 0 as never, overhang: mm(0) }])), tx("full", [{ op: "wall.add", id: "full" as never, storey: "s0" as never, a: { at: P(0, 4000) }, b: { at: P(8000, 4000) }, type: "wt" as never }]));
    const fb = bearingWalls(full.head, outsideWalls(full.head));
    expect(fb.has("full")).toBe(true);
    expect(spans(full.head, fb).roofs[0]!.span).toBeLessThan(before.roofs[0]!.span);
  });
});

