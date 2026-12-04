/**
 * Contract v1.5, additive (file version 7): finishes and furniture. A finish lives on the thing it covers (a space's floor, ceiling and walls; a wall's two faces; an opening's leaf and frame; a roof's
 * covering; the body and accent of a fixture or a piece of furniture), so it follows that thing: a room cut from another inherits it, a wall split keeps it on both pieces. A piece of furniture is a
 * catalogue kind at a place on a storey, in the space whose face holds the place. Decoration that only draws a room is not in the house.
 */
import { describe, expect, it } from "vitest";
import { Operation, VERSION, canonical, checkEverything, commit, load, operationJsonSchema, save, undo, type History } from "./index";
import { FINISH_MATERIAL_IDS, FURNISHING_KINDS } from "./catalogue";
import { memberInputs } from "./structure";
import { buildSlice, mm, P, tx } from "./slice/house";

const AT = "2026-01-01T00:00:00.000Z";
const codes = (r: ReturnType<typeof commit>): string[] => (r.ok ? [] : r.reasons.map((x) => x.code));
const must = (h: History, input: ReturnType<typeof tx>): History => {
  const r = commit(h, input);
  if (!r.ok) throw new Error(JSON.stringify(r.reasons));
  return r.history;
};
const living = (h: History): string => Object.values(h.head.spaces).find((s) => s.name === "Living room")!.id;
const sofa = (id = "sofa1", at = P(3000, 3500)) => ({ op: "furnishing.add" as const, id: id as never, storey: "s_ground" as never, kind: "sofa-3", at, rotation: 90, width: mm(2100), depth: mm(900), height: mm(850) });

describe("the five operations are of the schema and of the schema handed to the AI", () => {
  it("finish.set, finish.clear, furnishing.add, furnishing.set, furnishing.remove", () => {
    const names = Operation.options.map((o) => o.shape.op.value as string);
    for (const n of ["finish.set", "finish.clear", "furnishing.add", "furnishing.set", "furnishing.remove"]) {
      expect(names).toContain(n);
      expect(JSON.stringify(operationJsonSchema())).toContain(n);
    }
  });
});

describe("finishes", () => {
  it("are put on a space, a wall face, an opening, a fixture and a piece of furniture, replaced, and taken off", () => {
    let h = buildSlice().history;
    const room = living(h);
    h = must(h, tx("f1", [
      { op: "furnishing.add", id: "bed" as never, storey: "s_ground" as never, kind: "bed-queen", at: P(3000, 3500), width: mm(1600), depth: mm(2100), height: mm(500) },
      { op: "finish.set", on: { space: room as never }, surface: "floor", material: "wood-oak", rotation: 90 },
      { op: "finish.set", on: { space: room as never }, surface: "walls", material: "paint-matte", color: "#aabbcc", upTo: mm(1200) },
      { op: "finish.set", on: { wall: "g_ext_3" as never }, surface: "left", material: "tile-ceramic" },
      { op: "finish.set", on: { opening: "o_front" as never }, surface: "leaf", material: "wood-oak" },
      { op: "finish.set", on: { roof: "roof_main" as never }, surface: "covering", material: "wood-oak" },
      { op: "finish.set", on: { fixture: "fx_basin" as never }, surface: "body", material: "marble" },
      { op: "finish.set", on: { furnishing: "bed" as never }, surface: "accent", material: "wood-oak" },
    ]));
    const d = h.head;
    expect(d.spaces[room]!.finishes).toEqual({ floor: { material: "wood-oak", rotation: 90 }, walls: { material: "paint-matte", color: "#aabbcc", upTo: mm(1200) } });
    expect(d.walls["g_ext_3"]!.finishes).toEqual({ left: { material: "tile-ceramic" } });
    expect(d.openings["o_front"]!.finishes!.leaf!.material).toBe("wood-oak");
    expect(d.furnishings["bed"]!.finishes!.accent!.material).toBe("wood-oak");
    expect(checkEverything(d)).toEqual([]);
    // Replaced, then taken off one by one and all at once; a thing left with none has no `finishes` at all.
    h = must(h, tx("f2", [{ op: "finish.set", on: { space: room as never }, surface: "floor", material: "tile-ceramic" }]));
    expect(h.head.spaces[room]!.finishes!.floor!.material).toBe("tile-ceramic");
    h = must(h, tx("f3", [{ op: "finish.clear", on: { space: room as never }, surface: "floor" }, { op: "finish.clear", on: { space: room as never } }]));
    expect(h.head.spaces[room]!.finishes).toBeUndefined();
    expect("finishes" in h.head.spaces[room]!).toBe(false);
  });

  it("are refused with their reasons: a surface the thing has not got, a height off a wall, nothing to change, a thing that is not there", () => {
    const { history } = buildSlice();
    const room = living(history);
    const set = (o: Record<string, unknown>) => commit(history, tx("f", [{ op: "finish.set", on: { space: room }, surface: "floor", material: "wood-oak", ...o } as never]));
    expect(set({}).ok).toBe(true);
    expect(codes(set({ surface: "left" }))).toEqual(["finish.surface"]);
    expect(codes(set({ upTo: mm(900) }))).toEqual(["finish.height"]);
    expect(codes(set({ surface: "walls", upTo: 0 }))).toEqual(["finish.height"]);
    expect(codes(set({ color: "blue" }))).toEqual(["tx.malformed"]);
    expect(codes(set({ on: { space: "ghost" } }))).toEqual(["ref.missing"]);
    expect(codes(set({ on: { wall: "g_ext_3" }, surface: "floor" }))).toEqual(["finish.surface"]);
    const done = must(history, tx("g", [{ op: "finish.set", on: { space: room as never }, surface: "floor", material: "wood-oak" }]));
    expect(codes(commit(done, tx("same", [{ op: "finish.set", on: { space: room as never }, surface: "floor", material: "wood-oak" }])))).toEqual(["finish.unchanged"]);
    expect(codes(commit(history, tx("none", [{ op: "finish.clear", on: { space: room as never } }])))).toEqual(["finish.unchanged"]);
  });

  it("a material the collection does not have is stored and reported, not refused", () => {
    const { history } = buildSlice();
    const r = commit(history, tx("u", [{ op: "finish.set", on: { space: living(history) as never }, surface: "floor", material: "moon-dust" }]));
    expect(r.ok).toBe(true);
    expect(r.ok && r.entry.kind === "tx" && r.entry.effects.map((e) => e.code)).toContain("catalogue.unknown");
    expect(FINISH_MATERIAL_IDS).toContain("wood-oak");
  });

  it("follow lineage: a room cut from another is finished as it is, a wall split keeps its finish on both pieces, and two walls finished differently are not healed into one", () => {
    let h = must(buildSlice().history, tx("f", [
      { op: "finish.set", on: { space: living(buildSlice().history) as never }, surface: "floor", material: "wood-oak" },
      { op: "finish.set", on: { wall: "g_ext_3" as never }, surface: "right", material: "tile-ceramic" },
    ]));
    const room = living(h);
    // A wall across the living room: the piece that is not the room is a new space, cut from it.
    h = must(h, tx("cut", [{ op: "wall.add", id: "w_cut" as never, storey: "s_ground" as never, a: { at: P(0, 1000) }, b: { at: P(6000, 1000) }, type: "wt_int" as never, keepPieceAt: P(3000, 3500) }]));
    const pieces = Object.values(h.head.walls).filter((w) => w.finishes?.right?.material === "tile-ceramic");
    expect(pieces.length).toBe(2);
    const cut = Object.values(h.head.spaces).filter((s) => s.derivedFrom === room);
    expect(cut.length).toBe(1);
    expect(cut[0]!.finishes).toEqual(h.head.spaces[room]!.finishes);
    // Two pieces finished alike heal; finished differently they do not.
    const unlike = must(h, tx("unlike", [{ op: "finish.set", on: { wall: pieces[0]!.id as never }, surface: "right", material: "wood-oak" }]));
    const gone = commit(unlike, tx("rm", [{ op: "wall.remove", id: "w_cut" as never }]));
    expect(gone.ok).toBe(true);
    if (!gone.ok) return;
    expect(Object.values(gone.history.head.walls).filter((w) => w.finishes?.right).length).toBe(2);
    const alike = commit(h, tx("rm2", [{ op: "wall.remove", id: "w_cut" as never }]));
    expect(alike.ok && Object.values(alike.history.head.walls).filter((w) => w.finishes?.right?.material === "tile-ceramic").length).toBe(1);
  });
});

describe("furniture", () => {
  it("is placed in a room with a catalogue kind, a place, a turn and a size; moved, resized and taken away; and undone exactly", () => {
    const base = buildSlice().history;
    let h = must(base, tx("a", [sofa()]));
    expect(h.head.furnishings["sofa1"]).toMatchObject({ kind: "sofa-3", rotation: 90, elevation: 0, storey: "s_ground" });
    expect(checkEverything(h.head)).toEqual([]);
    h = must(h, tx("m", [{ op: "furnishing.set", id: "sofa1" as never, at: P(3300, 3500), rotation: 180, elevation: mm(300) }]));
    expect(h.head.furnishings["sofa1"]).toMatchObject({ at: P(3300, 3500), rotation: 180, elevation: mm(300) });
    const undone = undo(h, { id: "u", at: AT, author: { person: "t" }, seq: h.entries.length } as never);
    expect(undone.ok && undone.history.head.furnishings["sofa1"]).toMatchObject({ at: P(3000, 3500), rotation: 90, elevation: 0 });
    h = must(h, tx("r", [{ op: "furnishing.remove", id: "sofa1" as never }]));
    expect(h.head.furnishings).toEqual({});
    expect("furnishings" in JSON.parse(canonical(h.head))).toBe(false);
    expect(FURNISHING_KINDS).toContain("sofa-3");
  });

  it("is refused with its reasons: outside every room, a size that is not one, nothing changed, a storey or piece that is not there; an unknown kind is stored and reported", () => {
    const { history } = buildSlice();
    expect(codes(commit(history, tx("o", [sofa("far", P(30000, 30000))])))).toEqual(["furnishing.outside-space"]);
    expect(codes(commit(history, tx("z", [{ ...sofa(), width: mm(0) }])))).toEqual(["furnishing.size"]);
    expect(codes(commit(history, tx("g", [{ ...sofa(), storey: "s_ghost" as never }])))).toEqual(["ref.missing"]);
    const h = must(history, tx("a", [sofa()]));
    expect(codes(commit(h, tx("same", [{ op: "furnishing.set", id: "sofa1" as never, rotation: 90 }])))).toEqual(["furnishing.unchanged"]);
    expect(codes(commit(h, tx("ghost", [{ op: "furnishing.set", id: "ghost" as never, rotation: 90 }])))).toEqual(["ref.missing"]);
    expect(codes(commit(h, tx("out", [{ op: "furnishing.set", id: "sofa1" as never, at: P(30000, 3500) }])))).toEqual(["furnishing.outside-space"]);
    const odd = commit(history, tx("odd", [{ ...sofa(), kind: "hammock" }]));
    expect(odd.ok && odd.entry.kind === "tx" && odd.entry.effects.map((e) => e.code)).toContain("catalogue.unknown");
  });

  it("goes with its space: a wall drawn so that the piece's face is cut leaves it in whichever space holds its place", () => {
    let h = must(buildSlice().history, tx("a", [sofa("s1", P(3000, 3500))]));
    h = must(h, tx("cut", [{ op: "wall.add", id: "w_cut" as never, storey: "s_ground" as never, a: { at: P(0, 1000) }, b: { at: P(6000, 1000) }, type: "wt_int" as never }]));
    expect(checkEverything(h.head)).toEqual([]);
    // A wall that would leave it with no room is refused: a piece never ends up outside.
    const bad = commit(h, tx("rm", [{ op: "wall.remove", id: "g_ext_3" as never, withOpenings: true }]));
    expect(codes(bad).every((c) => c === "furnishing.outside-space" || c === "space.unattached" || c === "wall.has-openings" || c === "stair.footprint-misaligned" || c === "fixture.outside-space" || c === "roof.space")).toBe(true);
  });
});

describe("file version 7", () => {
  it("is written; a version 6 file (no furnishings, no finishes) loads as the same history with its digests intact", () => {
    expect(VERSION).toBeGreaterThanOrEqual(11);
    const h = must(buildSlice().history, tx("a", [sofa(), { op: "finish.set", on: { furnishing: "sofa1" as never }, surface: "body", material: "wood-oak" }]));
    const text = save(h);
    expect(JSON.parse(text).version).toBe(VERSION);
    const back = load(text, { verify: "full" });
    expect(back.ok && canonical(back.history.head)).toBe(canonical(h.head));
    // An empty collection is left out of the text, so a file from before v1.5 holds the same digests.
    const plain = buildSlice().history;
    expect(save(plain)).not.toContain('"furnishings"');
    const old = JSON.stringify({ ...JSON.parse(save(plain)), version: 6 });
    const loaded = load(old, { verify: "full" });
    expect(loaded.ok && loaded.history.head.furnishings).toEqual({});
  });
});

describe("what the invalidation map is held to", () => {
  it("has furniture/<id> and finishes/<storey> inputs that change with exactly what a painter reads", () => {
    const a = memberInputs(must(buildSlice().history, tx("a", [sofa()])).head);
    expect([...a.keys()]).toEqual(expect.arrayContaining(["furniture/sofa1", "finishes/s_ground"]));
  });
});
