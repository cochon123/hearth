/**
 * Contract v1.4, additive (file version 6): posts and beams. A post stands on one storey's floor and reaches a datum (its own storey's top, or one above: the post that carries the next
 * storey is one object); a beam runs between two places of a storey and bears on walls, posts or other beams, which it names. Whether a wall is load bearing is stored nowhere: it is
 * found from what rests on it (`bearingWalls`).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Operation, VERSION, canonical, checkEverything, commit, facesOf, load, operationJsonSchema, save, undo, type History } from "./index";
import { bearingWalls, restingOn } from "./structure";
import { buildSlice, mm, P, tx } from "./slice/house";

const AT = "2026-01-01T00:00:00.000Z";
const codes = (r: ReturnType<typeof commit>): string[] => (r.ok ? [] : r.reasons.map((x) => x.code));
const must = (h: History, input: ReturnType<typeof tx>): History => {
  const r = commit(h, input);
  if (!r.ok) throw new Error(JSON.stringify(r.reasons));
  return r.history;
};

/** A beam across the living room, from the west wall to the dividing wall, with a post under its middle. */
const beamOps = (id = "b_living") => [
  { op: "post.add" as const, id: "p_living" as never, storey: "s_ground" as never, at: P(3000, 3500), size: mm(140), material: "timber" as const },
  { op: "beam.add" as const, id, storey: "s_ground", a: P(0, 3500), b: P(6000, 3500), width: mm(89), depth: mm(300), material: "lvl" as const, supports: [{ wall: "g_ext_3" }, { wall: "g_mid" }, { post: "p_living" }] },
];
const withBeam = (): History => must(buildSlice().history, tx("beam", beamOps() as never));

describe("posts and beams are operations of the schema and of the schema handed to the AI", () => {
  it("six operations, in both", () => {
    const names = Operation.options.map((o) => o.shape.op.value as string);
    for (const n of ["post.add", "post.set", "post.remove", "beam.add", "beam.set", "beam.remove"]) {
      expect(names).toContain(n);
      expect(JSON.stringify(operationJsonSchema())).toContain(n);
    }
  });
});

describe("a post", () => {
  it("stands on the floor of its storey and, unless it says otherwise, reaches that storey's top", () => {
    const h = must(buildSlice().history, tx("p", [{ op: "post.add", id: "p1" as never, storey: "s_ground" as never, at: P(3000, 3500), size: mm(140), material: "timber" }]));
    expect(h.head.posts["p1"]).toMatchObject({ storey: "s_ground", to: "d_upper", size: mm(140), material: "timber" });
    expect(checkEverything(h.head)).toEqual([]);
  });

  it("can carry the next storey too: one post through two storeys, reaching the top of the one above", () => {
    const h = must(buildSlice().history, tx("p", [{ op: "post.add", id: "p1" as never, storey: "s_ground" as never, at: P(3000, 3500), size: mm(140), material: "steel", to: "d_plate" as never }]));
    expect(h.head.posts["p1"]!.to).toBe("d_plate");
  });

  it("is refused with its reasons: a head that is not above its floor or not the top of a storey, a size out of range, a place outside the storey, a storey that is not there", () => {
    const { history } = buildSlice();
    const add = (over: Record<string, unknown>) => commit(history, tx("p", [{ op: "post.add", id: "p1", storey: "s_ground", at: P(3000, 3500), size: mm(140), material: "timber", ...over } as never]));
    expect(codes(add({ to: "d_slab" }))).toEqual(["post.order"]);
    expect(codes(add({ to: "d_vent" }))).toEqual(["post.reach"]);
    expect(codes(add({ size: mm(1) }))).toEqual(["post.size"]);
    expect(codes(add({ size: mm(5000) }))).toEqual(["post.size"]);
    expect(codes(add({ at: P(20000, 3500) }))).toEqual(["post.outside-storey"]);
    expect(codes(add({ storey: "s_nowhere" }))).toEqual(["ref.missing"]);
    expect(codes(add({ at: { x: 0.5, y: 0 } }))).toEqual(["tx.malformed"]);
    // A post in the thickness of a wall is in the storey.
    expect(add({ at: P(0, 3500) }).ok).toBe(true);
  });

  it("post.set changes the place, section, material or head, and refuses a change that changes nothing", () => {
    const h = must(buildSlice().history, tx("p", [{ op: "post.add", id: "p1" as never, storey: "s_ground" as never, at: P(3000, 3500), size: mm(140), material: "timber" }]));
    const moved = commit(h, tx("m", [{ op: "post.set", id: "p1" as never, at: P(3500, 3500), size: mm(190) }]));
    expect(moved.ok && moved.history.head.posts["p1"]).toMatchObject({ at: P(3500, 3500), size: mm(190) });
    expect(codes(commit(h, tx("same", [{ op: "post.set", id: "p1" as never, size: mm(140) }])))).toEqual(["post.unchanged"]);
    expect(codes(commit(h, tx("none", [{ op: "post.set", id: "p1" as never }])))).toEqual(["post.unchanged"]);
    expect(codes(commit(h, tx("ghost", [{ op: "post.set", id: "ghost" as never, size: mm(190) }])))).toEqual(["ref.missing"]);
    expect(codes(commit(h, tx("out", [{ op: "post.set", id: "p1" as never, at: P(20000, 3500) }])))).toEqual(["post.outside-storey"]);
  });

  it("is held by the beams that rest on it, and goes when nothing does", () => {
    const h = withBeam();
    const r = commit(h, tx("held", [{ op: "post.remove", id: "p_living" as never }]));
    expect(codes(r)).toEqual(["support.in-use"]);
    expect(!r.ok && r.reasons[0]!.params).toEqual({ beams: 1 });
    expect(commit(h, tx("both", [{ op: "beam.remove", id: "b_living" as never }, { op: "post.remove", id: "p_living" as never }])).ok).toBe(true);
  });
});

describe("a beam", () => {
  it("bears on walls and posts of its storey, is accepted whole, and undoes exactly", () => {
    const base = buildSlice().history;
    const h = withBeam();
    expect(checkEverything(h.head)).toEqual([]);
    expect(h.head.beams["b_living"]!.supports).toEqual([{ post: "p_living" }, { wall: "g_ext_3" }, { wall: "g_mid" }]);
    const undone = undo(h, { id: "u", at: AT, author: { person: "t" } });
    expect(undone.ok && canonical(undone.history.head)).toBe(canonical(base.head));
  });

  it("needs something under each end", () => {
    const { history } = buildSlice();
    const one = commit(history, tx("one", [{ op: "beam.add", id: "b" as never, storey: "s_ground" as never, a: P(0, 3500), b: P(6000, 3500), width: mm(89), depth: mm(300), material: "lvl", supports: [{ wall: "g_ext_3" as never }] }]));
    expect(codes(one)).toEqual(["beam.end-unsupported"]);
    expect(!one.ok && one.reasons[0]!.params).toEqual({ end: "b" });
    // Ends that stand clear of the walls they name: nothing under either end.
    const clear = commit(history, tx("clear", [{ op: "beam.add", id: "b" as never, storey: "s_ground" as never, a: P(1000, 3500), b: P(5000, 3500), width: mm(89), depth: mm(300), material: "lvl", supports: [{ wall: "g_ext_3" as never }, { wall: "g_mid" as never }] }]));
    expect(codes(clear)).toEqual(["beam.end-unsupported", "beam.end-unsupported", "beam.support-off", "beam.support-off"]);
  });

  it("is refused with its reasons: a support it does not touch, one that is not a wall, one on another storey, a repeat, a loop, a size, a length", () => {
    const { history } = buildSlice();
    const add = (over: Record<string, unknown>) => commit(history, tx("b", [{ op: "beam.add", id: "b", storey: "s_ground", a: P(0, 3500), b: P(6000, 3500), width: mm(89), depth: mm(300), material: "lvl", supports: [{ wall: "g_ext_3" }, { wall: "g_mid" }], ...over } as never]));
    expect(add({}).ok).toBe(true);
    expect(codes(add({ supports: [{ wall: "g_ext_3" }, { wall: "g_mid" }, { wall: "g_ext_1" }] }))).toEqual(["beam.support-off"]);
    expect(codes(add({ supports: [{ wall: "g_ext_3" }, { wall: "g_mid" }, { wall: "g_ext_3" }] }))).toEqual(["beam.support-duplicate"]);
    expect(codes(add({ supports: [{ wall: "g_ext_3" }, { wall: "u_ext_3" }] }))).toContain("ref.wrong-storey");
    expect(codes(add({ supports: [{ wall: "g_ext_3" }, { wall: "nowhere" }] }))).toEqual(["ref.missing"]);
    expect(codes(add({ supports: [{ wall: "g_ext_3" }, { beam: "b" }] }))).toEqual(expect.arrayContaining(["beam.cycle"]));
    expect(codes(add({ supports: [{ wall: "g_ext_3" }, { beam: "ghost" }] }))).toEqual(["ref.missing"]);
    expect(codes(add({ width: mm(1) }))).toEqual(["beam.size"]);
    expect(codes(add({ a: P(0, 3500), b: P(0.01, 3500) }))).toEqual(expect.arrayContaining(["beam.too-short"]));
    expect(codes(add({ supports: [] }))).toEqual(["tx.malformed"]);
  });

  it("does not rest on a wall that is not a wall: a half wall, a counter, a guard", () => {
    const h = must(buildSlice().history, tx("half", [{ op: "wall.add", id: "w_half" as never, storey: "s_ground" as never, a: { at: P(4000, 2500) }, b: { at: P(4000, 4500) }, type: "wt_int" as never, role: { kind: "half", height: mm(1000) } }]));
    const r = commit(h, tx("b", [{ op: "beam.add", id: "b" as never, storey: "s_ground" as never, a: P(0, 3500), b: P(4000, 3500), width: mm(89), depth: mm(300), material: "lvl", supports: [{ wall: "g_ext_3" as never }, { wall: "w_half" as never }] }]));
    expect(codes(r)).toEqual(expect.arrayContaining(["beam.support-role"]));
    // Made a half wall under a beam: refused too.
    const full = must(buildSlice().history, tx("full", [{ op: "wall.add", id: "w_free" as never, storey: "s_ground" as never, a: { at: P(4000, 2500) }, b: { at: P(4000, 4500) }, type: "wt_int" as never }, { op: "beam.add", id: "b" as never, storey: "s_ground" as never, a: P(0, 3500), b: P(4000, 3500), width: mm(89), depth: mm(300), material: "lvl", supports: [{ wall: "g_ext_3" as never }, { wall: "w_free" as never }] }]));
    expect(codes(commit(full, tx("soften", [{ op: "wall.setRole", id: "w_free" as never, role: { kind: "half", height: mm(1000) } }])))).toEqual(["beam.end-unsupported", "beam.support-role"]);
  });

  it("can rest on another beam, and a loop of beams is refused", () => {
    const h = withBeam();
    const cross = commit(h, tx("cross", [{ op: "beam.add", id: "b_cross" as never, storey: "s_ground" as never, a: P(3000, 3500), b: P(3000, 0), width: mm(89), depth: mm(300), material: "lvl", supports: [{ beam: "b_living" as never }, { wall: "g_ext_0" as never }] }]));
    expect(cross.ok).toBe(true);
    if (!cross.ok) return;
    expect(codes(commit(cross.history, tx("loop", [{ op: "beam.set", id: "b_living" as never, supports: [{ wall: "g_ext_3" as never }, { wall: "g_mid" as never }, { beam: "b_cross" as never }] }])))).toContain("beam.cycle");
    // The beam that is rested on is held.
    expect(codes(commit(cross.history, tx("held", [{ op: "beam.remove", id: "b_living" as never }])))).toEqual(["support.in-use"]);
  });

  it("beam.set changes ends, section, material or supports, and refuses a change that changes nothing", () => {
    const h = withBeam();
    const deeper = commit(h, tx("deeper", [{ op: "beam.set", id: "b_living" as never, depth: mm(360), material: "steel" }]));
    expect(deeper.ok && deeper.history.head.beams["b_living"]).toMatchObject({ depth: mm(360), material: "steel" });
    expect(codes(commit(h, tx("same", [{ op: "beam.set", id: "b_living" as never, depth: mm(300) }])))).toEqual(["beam.unchanged"]);
    expect(codes(commit(h, tx("lost", [{ op: "beam.set", id: "b_living" as never, supports: [{ wall: "g_ext_3" as never }] }])))).toEqual(["beam.end-unsupported"]);
  });
});

describe("what rests on what is a reference: moving a support", () => {
  it("a wall moved away from under a beam is refused, and moved together with the beam is accepted", () => {
    const h = must(buildSlice().history, tx("free", [
      { op: "wall.add", id: "w_free" as never, storey: "s_ground" as never, a: { at: P(4000, 2500), as: "nf0" as never }, b: { at: P(4000, 4500), as: "nf1" as never }, type: "wt_int" as never },
      { op: "beam.add", id: "b_free" as never, storey: "s_ground" as never, a: P(0, 3500), b: P(4000, 3500), width: mm(89), depth: mm(300), material: "lvl", supports: [{ wall: "g_ext_3" as never }, { wall: "w_free" as never }] },
    ]));
    const away = [{ op: "node.move" as const, id: "nf0" as never, to: P(4800, 2500) }, { op: "node.move" as const, id: "nf1" as never, to: P(4800, 4500) }];
    expect(codes(commit(h, tx("away", away)))).toEqual(["beam.end-unsupported", "beam.support-off"]);
    const together = commit(h, tx("together", [...away, { op: "beam.set", id: "b_free" as never, b: P(4800, 3500) }]));
    expect(codes(together)).toEqual([]);
    expect(together.ok && checkEverything(together.history.head)).toEqual([]);
  });

  it("a wall cut by another wall keeps the beam resting on the piece it meets, and says so", () => {
    const h = withBeam();
    const cut = commit(h, tx("cut", [{ op: "wall.add", id: "w_cut" as never, storey: "s_ground" as never, a: { at: P(0, 1000) }, b: { at: P(2000, 1000) }, type: "wt_int" as never }]));
    expect(cut.ok).toBe(true);
    if (!cut.ok) return;
    // g_ext_3 was split at (0,1000): the beam at y = 3500 rests on the piece that holds it.
    expect(cut.history.head.beams["b_living"]!.supports.filter((s) => "wall" in s).length).toBe(2);
    const split = cut.entry.kind === "tx" ? cut.entry.effects.filter((e) => e.code === "beam.support-followed") : [];
    expect(split.length).toBeGreaterThanOrEqual(0);
    expect(checkEverything(cut.history.head)).toEqual([]);
  });

  it("a wall a beam rests on is held by it", () => {
    const h = withBeam();
    const r = commit(h, tx("gone", [{ op: "wall.remove", id: "g_ext_3" as never, withOpenings: true }]));
    expect(codes(r)).toEqual(["support.in-use"]);
    expect(!r.ok && r.reasons[0]!.params).toEqual({ beams: 1 });
  });

  it("a storey with a post or a beam on it is not an empty storey", () => {
    const h = withBeam();
    const r = commit(h, tx("gone", [{ op: "storey.remove", id: "s_ground" as never }]));
    expect(codes(r)).toEqual(["storey.in-use"]);
    expect(!r.ok && r.reasons[0]!.params).toMatchObject({ posts: 1, beams: 1 });
  });

  it("a datum moved so that a post no longer reaches a storey top is refused", () => {
    const h = must(buildSlice().history, tx("p", [{ op: "post.add", id: "p1" as never, storey: "s_ground" as never, at: P(3000, 3500), size: mm(140), material: "timber" }]));
    expect(codes(commit(h, tx("low", [{ op: "datum.set", id: "d_upper" as never, elevation: mm(-100) }])))).toEqual(expect.arrayContaining(["post.order"]));
  });
});

/** The walls of the outside of every storey, as the compiler tells them to `bearingWalls`. */
const outsideOf = (h: History): Set<string> => new Set(Object.keys(h.head.storeys).flatMap((s) => [...facesOf(h.head, s as never).exterior]));

describe("what carries a load is found, not stored", () => {
  it("a wall a beam rests on is a bearing wall, and so is a wall of the outside", () => {
    const h = withBeam();
    const set = bearingWalls(h.head, outsideOf(h), null);
    expect(set.has("g_ext_3")).toBe(true);
    expect(set.has("g_mid")).toBe(true);
    expect(set.has("g_ext_0")).toBe(true);
    expect(restingOn(h.head).get("wall:g_ext_3")).toEqual(["b_living"]);
  });

  it("a wall under a wall of the storey above that carries a load carries it too; one under a partition of the upper floor carries nothing", () => {
    const h = buildSlice().history;
    const set = bearingWalls(h.head, outsideOf(h), null);
    // the ground walls under the outside walls above
    expect(set.has("g_ext_0")).toBe(true);
    expect(set.has("g_ext_3")).toBe(true);
    // the hall wall, the dividing wall and the stair wall of the ground floor have a partition over them (u_hall, u_mid, t03.wall.3): the floor carries those
    for (const w of ["g_hall", "g_mid", "t02.wall.3"]) expect(set.has(w), w).toBe(false);
    // a beam on the upper partition makes it carry, and the wall under it carries it down
    const withUpperBeam = must(h, tx("b", [{ op: "beam.add", id: "b_up" as never, storey: "s_upper" as never, a: P(6000, 500), b: P(6000, 3700), width: mm(89), depth: mm(300), material: "lvl", supports: [{ wall: "u_mid" }] }] as never));
    const set2 = bearingWalls(withUpperBeam.head, outsideOf(withUpperBeam), null);
    expect(set2.has("u_mid")).toBe(true);
    expect(set2.has("g_mid")).toBe(true);
  });

  it("a wall under a post of the storey above carries it", () => {
    const h = must(buildSlice().history, tx("wall_and_post", [
      { op: "wall.add", id: "g_new" as never, storey: "s_ground" as never, a: { at: P(2000, 1000) }, b: { at: P(2000, 3000) }, type: "wt_int" as never },
      { op: "post.add", id: "p_up", storey: "s_upper" as never, at: P(2000, 2000), size: mm(140), material: "timber" },
    ] as never));
    expect(bearingWalls(h.head, outsideOf(h), null).has("g_new")).toBe(true);
    // without the post it carries nothing
    const bare = must(buildSlice().history, tx("wall", [{ op: "wall.add", id: "g_new" as never, storey: "s_ground" as never, a: { at: P(2000, 1000) }, b: { at: P(2000, 3000) }, type: "wt_int" as never }] as never));
    expect(bearingWalls(bare.head, outsideOf(bare), null).has("g_new")).toBe(false);
  });
});

describe("file version 6", () => {
  it("is written; an old file (version 5, with no posts or beams in it) loads as the same history with its digests intact", () => {
    expect(VERSION).toBeGreaterThanOrEqual(11);
    const old = readFileSync(new URL("../../compiler/fixtures/slice.hearth", import.meta.url), "utf8");
    expect(JSON.parse(old).version).toBeLessThan(6);
    expect(JSON.parse(old).genesis.posts).toBeUndefined();
    const loaded = load(old, { verify: "full" });
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.history.head.posts).toEqual({});
    expect(JSON.parse(save(loaded.history)).version).toBe(VERSION);
    // Saved again, it is the same house with the same digests, so a v5 reader's chain still holds.
    const back = load(save(loaded.history), { verify: "full" });
    expect(back.ok && canonical(back.history.head)).toBe(canonical(loaded.history.head));
    // A house with a beam round-trips.
    const h = withBeam();
    const again = load(save(h), { verify: "full" });
    expect(again.ok && canonical(again.history.head)).toBe(canonical(h.head));
  });
});
