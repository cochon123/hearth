/**
 * Faults found by the review of PR #82, each with its test.
 */
import { describe, expect, it } from "vitest";
import { applyPatch, applyTransaction, canonical, commit, digest, load, mergeBranch, openBranch, branchCommit, save, undo, undoTurn, type History } from "./index";
import { checkAll, seal, tip } from "./history";
import { AT, buildSlice, mm, P, tx } from "./slice/house";
import { must, studio } from "./slice/lab";

const who = { id: "u", at: AT, author: { person: "owner" } } as const;
const codes = (r: { ok: boolean; reasons?: { code: string }[] }) => (r.ok ? [] : (r.reasons ?? []).map((x) => x.code));

describe("1. undo past a later edit never stores an inconsistent house", () => {
  it("refuses to shorten a wall under a window that was added after it was lengthened", () => {
    let h = studio(4000, 3000);
    h = must(h, tx("longer", [{ op: "node.move", id: "c1" as never, to: P(6000, 0) }], "Lengthen the north wall to 6 m"));
    h = must(h, tx("window", [{ op: "opening.add", id: "win" as never, wall: "cw0" as never, kind: "window", style: "fixed", from: mm(4500), to: mm(5500), sill: mm(900), head: mm(2100) }]));
    expect(checkAll(h.head)).toEqual([]);
    const lengthening = h.entries.find((e) => e.kind === "tx" && e.tx.id === "longer")!;
    const r = undo(h, { ...who, seq: lengthening.seq });
    expect(r.ok).toBe(false);
    expect(codes(r)).toContain("opening.outside-wall");
    // Nothing was appended, and the head is exactly what it was.
    const last = h.entries.at(-1)!;
    expect(last.kind === "tx" && last.tx.id).toBe("window");
    expect(checkAll(h.head)).toEqual([]);
  });

  it("refuses to undo a node move when that would make walls that were added since cross or overlap", () => {
    let h = studio(4000, 3000);
    h = must(h, tx("taller", [{ op: "node.move", id: "c2" as never, to: P(4000, 6000) }, { op: "node.move", id: "c3" as never, to: P(0, 6000) }], "Make the room 6 m deep"));
    h = must(h, tx("cross", [{ op: "wall.add", id: "bar" as never, storey: "s0" as never, a: { at: P(0, 5000), as: "ba" as never }, b: { at: P(4000, 5000), as: "bb" as never }, type: "wt" as never }], "A wall at 5 m"));
    const taller = h.entries.find((e) => e.kind === "tx" && e.tx.id === "taller")!;
    const r = undo(h, { ...who, seq: taller.seq });
    expect(r.ok).toBe(false);
    expect(codes(r).some((c) => c.startsWith("wall."))).toBe(true);
    expect(checkAll(h.head)).toEqual([]);
  });

  it("refuses to undo a whole turn when the person's later edits make the inverse inconsistent", () => {
    let h = studio(4000, 3000);
    const base = h;
    let b = openBranch(h, "turn");
    const step = branchCommit(b, tx("ai-longer", [{ op: "node.move", id: "c1" as never, to: P(6000, 0) }], "AI", "ai-1"));
    if (!step.ok) throw new Error("step failed");
    b = step.branch;
    const m = mergeBranch(h, b);
    if (!m.ok) throw new Error("merge failed");
    h = must(m.history, tx("p-window", [{ op: "opening.add", id: "win" as never, wall: "cw0" as never, kind: "window", style: "fixed", from: mm(4500), to: mm(5500), sill: mm(900), head: mm(2100) }]));
    const r = undoTurn(h, m.entries.map((e) => e.seq), who);
    expect(r.ok).toBe(false);
    expect(codes(r)).toContain("opening.outside-wall");
    void base;
  });

  it("still undoes exactly when nothing is in the way", () => {
    const h = must(studio(), tx("ok", [{ op: "datum.add", id: "d_x" as never, name: "X", elevation: mm(100) }]));
    const r = undo(h, who);
    expect(r.ok && Object.keys(r.history.head.datums).sort()).toEqual(["d0", "d1"]);
  });
});

describe("2. a stair stands in two footprints that contain each other", () => {
  /** Two storeys, a 3 m square room on each, the upper one shifted by `dx`; both are the stairwell. */
  function twoStoreys(dx: number): History {
    let h = studio(3000, 3000);
    h = must(h, tx("up", [
      { op: "datum.add", id: "d2" as never, name: "Upper", elevation: mm(2700) },
      { op: "datum.add", id: "d3" as never, name: "Plate", elevation: mm(5400) },
      { op: "storey.add", id: "s1" as never, name: "Upper", floor: "d1" as never, top: "d3" as never },
      ...[P(dx, 0), P(dx + 3000, 0), P(dx + 3000, 3000), P(dx, 3000)].map((at, i, c) => ({
        op: "wall.add" as const,
        id: `uw${i}` as never,
        storey: "s1" as never,
        a: i === 0 ? { at, as: "u0" as never } : { node: `u${i}` as never },
        b: i === 3 ? { node: "u0" as never } : { at: c[i + 1]!, as: `u${i + 1}` as never },
        type: "wt" as never,
      })),
    ]));
    // d1 is the first storey's top; the upper storey stands on it.
    return h;
  }
  const stairTx = (h: History) => {
    const ground = Object.values(h.head.spaces).find((s) => s.storey === "s0")!;
    const upper = Object.values(h.head.spaces).find((s) => s.storey === "s1")!;
    return tx("stair", [
      { op: "space.set", id: ground.id as never, name: "Stair", use: "stair", intent: "covered" },
      { op: "space.set", id: upper.id as never, name: "Stair", use: "stair", intent: "covered" },
      { op: "stair.add", id: "st" as never, lower: "d0" as never, upper: "d1" as never, lowerSpace: ground.id as never, upperSpace: upper.id as never },
    ]);
  };

  it("accepts a stair whose two footprints are the same", () => {
    const h = twoStoreys(0);
    expect(commit(h, stairTx(h)).ok).toBe(true);
  });

  it("refuses a stair whose upper footprint is 4 m from the lower one", () => {
    const h = twoStoreys(4000);
    const r = commit(h, stairTx(h));
    expect(codes(r)).toEqual(["stair.footprint-misaligned"]);
  });

  it("refuses a stair that only touches: the footprints share a corner and nothing else", () => {
    const h = twoStoreys(3000);
    expect(codes(commit(h, stairTx(h)))).toEqual(["stair.footprint-misaligned"]);
  });

  it("keeps the slice stair", () => {
    const { history } = buildSlice();
    expect(checkAll(history.head)).toEqual([]);
    expect(Object.keys(history.head.stairs)).toEqual(["stair_main"]);
  });
});

describe("3. a legal transaction id can always be saved", () => {
  const long = (n: number) => `t${"x".repeat(n - 1)}`;

  it("accepts a transaction id of the longest allowed length, derives legal ids from it, and saves and loads it", () => {
    const id = long(48);
    expect(id).toHaveLength(48);
    const h = studio();
    const r = commit(h, tx(id, [{ op: "wall.add", id: "mid" as never, storey: "s0" as never, a: { at: P(2000, 0) }, b: { at: P(2000, 3000) }, type: "wt" as never }]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const derived = Object.keys(r.history.head.spaces).filter((k) => k.startsWith(id));
    expect(derived.length).toBeGreaterThan(0);
    expect(derived.every((k) => k.length <= 63)).toBe(true);
    const back = load(save(r.history));
    expect(back.ok && save(back.history)).toBe(save(r.history));
  });

  it("refuses a longer transaction id up front, as malformed, rather than storing what cannot be saved", () => {
    const h = studio();
    const r = applyTransaction(h.head, tx(long(61), [{ op: "datum.add", id: "d_x" as never, name: "X", elevation: mm(1) }]));
    expect(codes(r)).toContain("tx.malformed");
    expect(commit(h, tx(long(49), [{ op: "datum.add", id: "d_x" as never, name: "X", elevation: mm(1) }])).ok).toBe(false);
  });

  it("reports a head that is not a document as a shape fault, with the place, not as a bad checksum", () => {
    const h = studio();
    // An entry that adds an entity with an illegal id, correctly chained, with a head snapshot of the resulting document: only the shape is wrong.
    const bad = { c: "datums" as const, id: "BAD", before: null, after: { id: "BAD", name: "x", elevation: 0 } };
    const applied = applyPatch(h.head, [bad]);
    if (!applied.ok) throw new Error("patch");
    const file = JSON.parse(save(h));
    const entry = seal({ kind: "undo" as const, seq: h.entries.length + 1, parent: tip(h), id: "u", at: AT, author: { person: "o" }, undoes: 1, patch: [bad] });
    file.entries.push(entry);
    file.snapshots = [{ seq: file.entries.length, doc: applied.doc, digest: digest(applied.doc) }];
    file.head = digest(applied.doc);
    const r = load(JSON.stringify(file));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.fault.code).toBe("file.shape");
    expect(!r.ok && r.fault.code === "file.shape" && r.fault.path).toContain("datums");
  });
});

describe("4. nested fields are refused, never dropped", () => {
  const { history, spaces } = buildSlice();
  const doc = history.head;
  const refuse = (input: unknown) => {
    const r = applyTransaction(doc, input as never);
    expect(codes(r)).toContain("tx.malformed");
    expect(canonical(doc)).toBe(canonical(history.head));
    return r;
  };
  const base = { id: "strict", at: AT, author: { person: "o" } };

  it("a z on a point", () => {
    refuse({ ...base, ops: [{ op: "node.move", id: "u_nw", to: { x: 0, y: 0, z: 5 } }] });
  });
  it("a height on a role that has none", () => {
    refuse({ ...base, ops: [{ op: "wall.setRole", id: "u_ext_0", role: { kind: "wall", height: 9000 } }] });
  });
  it("a heigth typo on a half wall", () => {
    refuse({ ...base, ops: [{ op: "wall.setRole", id: "u_ext_0", role: { kind: "half", heigth: 9000 } }] });
  });
  it("a stack on a drain end that names a fixture", () => {
    refuse({ ...base, ops: [{ op: "run.add", id: "r", from: { fixture: "fx_toilet", port: "drain", stack: "stack_main" }, to: { stack: "stack_main", storey: "s_upper" }, path: [], drop: 100, diameter: 750, material: "PVC" }] });
  });
  it("an ai on a person author", () => {
    refuse({ ...base, author: { person: "o", ai: "x" }, ops: [{ op: "space.set", id: spaces.bedroom, name: "Den" }] });
  });
  it("a notes on the transaction", () => {
    refuse({ ...base, notes: "oops", ops: [{ op: "space.set", id: spaces.bedroom, name: "Den" }] });
  });
});

describe("5. a survivor that is not in the join is refused", () => {
  const living = () => {
    // A room cut in two, and the wall between them.
    let h = studio(4000, 3000);
    h = must(h, tx("cut", [{ op: "wall.add", id: "mid" as never, storey: "s0" as never, a: { at: P(1500, 0) }, b: { at: P(1500, 3000) }, type: "wt" as never }]));
    return h;
  };
  const remove = (survivor: string) => tx("join", [{ op: "wall.remove", id: "mid" as never, survivor: survivor as never }]);

  it("refuses an id that does not exist", () => {
    const h = living();
    const r = commit(h, remove("nobody"));
    expect(codes(r)).toEqual(["ref.missing"]);
    expect(h.head.walls["mid"]).toBeDefined();
  });

  it("refuses a retired id, naming it", () => {
    let h = living();
    const spaces = Object.keys(h.head.spaces);
    const child = Object.values(h.head.spaces).find((s) => s.derivedFrom)!;
    h = must(h, remove(child.id)); // joins; the other one is retired now
    const retired = Object.keys(h.head.retired)[0]!;
    h = must(h, tx("cut2", [{ op: "wall.add", id: "mid2" as never, storey: "s0" as never, a: { at: P(1500, 0) }, b: { at: P(1500, 3000) }, type: "wt" as never }]));
    const r = commit(h, tx("join2", [{ op: "wall.remove", id: "mid2" as never, survivor: retired as never }]));
    expect(codes(r)).toEqual(["ref.retired"]);
    void spaces;
  });

  it("refuses a room somewhere else, and leaves the wall standing", () => {
    const { history, spaces } = buildSlice();
    const wall = Object.values(history.head.walls).find((w) => w.storey === "s_ground" && [w.a, w.b].includes("g_hall0" as never) && [w.a, w.b].includes("g_hall1" as never))!;
    const r = commit(history, tx("x", [{ op: "wall.remove", id: wall.id, withOpenings: true, survivor: spaces.bedroom as never }]));
    expect(codes(r)).toEqual(["ref.missing"]);
    expect(!r.ok && r.reasons[0]!.params).toMatchObject({ why: "not-in-join" });
    expect(history.head.walls[wall.id]).toBeDefined();
  });

  it("still accepts a survivor that is one of the two rooms", () => {
    const h = living();
    const child = Object.values(h.head.spaces).find((s) => s.derivedFrom)!;
    expect(commit(h, remove(child.id)).ok).toBe(true);
  });

  it("holds for wall.setRole too", () => {
    const h = living();
    const r = commit(h, tx("lower", [{ op: "wall.setRole", id: "mid" as never, role: { kind: "half", height: mm(900) }, survivor: "nobody" as never }]));
    expect(codes(r)).toEqual(["ref.missing"]);
  });
});
