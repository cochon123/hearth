/**
 * The incremental check looks only at what a transaction touched and what stands near it, and gives the reasons the full check gives.
 * The random walk proves the second on every result it reaches; this file shows the first, and the same equivalence on the refusals the
 * other tests already know.
 */
import { describe, expect, it } from "vitest";
import { applyTransaction, commit, createHistory, emptyDoc, type History, type TransactionInput } from "./index";
import { checkEverything, counters, resetCounters } from "./check";
import { buildSlice, mm, P, sliceTransactions, tx } from "./slice/house";
import { courtyardHouse, courtyardTransactions } from "./slice/courtyard";
import { must, setup, studio } from "./slice/lab";

/** n x n rooms of 4 m: 2n(n + 1) walls on one storey. */
function grid(n: number): History {
  let h = must(createHistory(emptyDoc("grid")), tx("setup1", setup));
  const cell = 4000;
  const node = (i: number, j: number) => `n${i}_${j}`;
  const ops: TransactionInput["ops"] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i < n; i++) ops.push({ op: "wall.add", id: `h${i}_${j}` as never, storey: "s0" as never, a: i === 0 ? { at: P(0, j * cell), as: node(0, j) as never } : { node: node(i, j) as never }, b: { at: P((i + 1) * cell, j * cell), as: node(i + 1, j) as never }, type: "wt" as never });
  for (let i = 0; i <= n; i++) for (let j = 0; j < n; j++) ops.push({ op: "wall.add", id: `v${i}_${j}` as never, storey: "s0" as never, a: { node: node(i, j) as never }, b: { node: node(i, j + 1) as never }, type: "wt" as never });
  for (let k = 0, part = 0; k < ops.length; k += 500, part++) h = must(h, tx(`grid${part}`, ops.slice(k, k + 500)));
  return h;
}

describe("the incremental check looks at what changed and what is near it", () => {
  const h = grid(12);
  const walls = Object.keys(h.head.walls).length;
  const move = tx("mv", [{ op: "node.move", id: "n6_6" as never, to: P(24100, 24100) }]);

  it("examines a few hundred pairs, not the tens of thousands the full check does, and agrees with it", () => {
    expect(walls).toBe(312);
    resetCounters();
    const incremental = applyTransaction(h.head, move, { crossCheck: false });
    const few = { ...counters };
    expect(incremental.ok).toBe(true);
    resetCounters();
    expect(checkEverything(h.head)).toEqual([]);
    const all = { ...counters };
    // Everything: 312 walls against 312 walls, and 169 corners against 312 walls.
    expect(all.wallPairs).toBeGreaterThan(40_000);
    expect(all.cornerAndWall).toBeGreaterThan(40_000);
    // The moved corner, its four walls, and what is within a hand of them.
    expect(few.wallPairs).toBeLessThan(200);
    expect(few.cornerAndWall).toBeLessThan(400);
    expect(few.wallPairs * 100).toBeLessThan(all.wallPairs);
  });

  it("looks at about the same number of pairs wherever the storey is, however big it is: the work depends on the change", () => {
    const small = grid(6);
    const big = grid(14);
    const count = (house: History, id: string) => {
      resetCounters();
      applyTransaction(house.head, tx("mv", [{ op: "node.move", id: id as never, to: P(12100, 12100) }]));
      return counters.wallPairs + counters.cornerAndWall + counters.cornerPairs;
    };
    const a = count(small, "n3_3");
    const b = count(big, "n3_3");
    expect(b).toBeLessThan(a * 2);
  });

  it("agrees with the full check when it refuses: a corner dragged across a wall, and a wall added across a room", () => {
    const across = applyTransaction(h.head, tx("x", [{ op: "node.move", id: "n6_6" as never, to: P(32000, 6000) }]), { crossCheck: true });
    expect(across.ok).toBe(false);
    const wall = applyTransaction(h.head, tx("y", [{ op: "wall.add", id: "diag" as never, storey: "s0" as never, a: { at: P(1000, 1000), as: "da" as never }, b: { at: P(7000, 7000), as: "db" as never }, type: "wt" as never }]), { crossCheck: true });
    expect(wall.ok).toBe(false);
  });
});

describe("the two checks agree on every step that builds the houses, and on the refusals the model tests know", () => {
  it("the slice house, the courtyard house and the double-height house, one transaction at a time", () => {
    for (const list of [sliceTransactions(), courtyardTransactions()]) {
      let h = createHistory(emptyDoc("h"));
      for (const t of list) {
        const r = commit(h, t, undefined, { crossCheck: true });
        if (!r.ok) throw new Error(JSON.stringify(r.reasons));
        h = r.history;
      }
    }
    expect(buildSlice().history.entries.length).toBe(7);
    expect(courtyardHouse().history.entries.length).toBe(6);
  });

  it("refusals", () => {
    const { history, spaces } = buildSlice();
    const bad: TransactionInput[] = [
      tx("b1", [{ op: "wall.add", id: "w" as never, storey: "s_upper" as never, a: { at: P(1000, 1000), as: "ya" as never }, b: { at: P(1050, 1000), as: "yb" as never }, type: "wt_int" as never }]),
      tx("b2", [{ op: "wall.add", id: "w" as never, storey: "s_upper" as never, a: { at: P(1000, 1000), as: "xa" as never }, b: { at: P(8000, 3000), as: "xb" as never }, type: "wt_int" as never }]),
      tx("b3", [{ op: "opening.add", id: "o" as never, wall: "u_ext_0" as never, kind: "window", style: "fixed", from: mm(2000), to: mm(3000), sill: mm(900), head: mm(2100) }]),
      tx("b4", [{ op: "opening.add", id: "o" as never, wall: "u_ext_0" as never, kind: "window", style: "fixed", from: mm(8500), to: mm(9500), sill: mm(900), head: mm(2100) }]),
      tx("b5", [{ op: "wall.setRole", id: "u_ext_0" as never, role: { kind: "half", height: mm(900) } }]),
      tx("b6", [{ op: "fixture.add", id: "fx" as never, storey: "s_upper" as never, kind: "toilet", at: P(20000, 20000) }]),
      tx("b7", [{ op: "stair.add", id: "st2" as never, lower: "d_ground" as never, upper: "d_upper" as never, lowerSpace: spaces.living as never, upperSpace: spaces.bedroom as never }]),
      tx("b8", [{ op: "node.move", id: "u_ne" as never, to: P(2000, 0) }]),
      tx("b9", [{ op: "space.set", id: spaces.living as never, intent: "void", span: "s_ground" as never, spanAt: P(3000, 3000) }]),
      tx("b10", [{ op: "datum.add", id: "d_x" as never, name: "x", elevation: mm(100) }, { op: "storey.add", id: "s_x" as never, name: "x", floor: "d_x" as never, top: "d_x" as never }]),
    ];
    for (const b of bad) applyTransaction(history.head, b, { crossCheck: true });
    // And the model tests' standing example, a studio cut in two.
    commit(studio(), tx("cut", [{ op: "wall.add", id: "mid" as never, storey: "s0" as never, a: { at: P(2000, 0) }, b: { at: P(2000, 3000) }, type: "wt" as never }]), undefined, { crossCheck: true });
  });
});
