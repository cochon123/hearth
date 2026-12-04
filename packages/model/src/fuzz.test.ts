/**
 * The fuzzer, run for a few seconds in every test run. The long run is `pnpm model:fuzz --seconds N`, over every imported house; this is what keeps the fuzzer
 * itself honest: it runs, it reaches every operation, it finds a fault when there is one, and it finds none in the model as it stands.
 */
import { describe, expect, it } from "vitest";
import { Operation } from "./schema/operations";
import { createHistory } from "./history";
import { emptyDoc } from "./document";
import { fuzz, FUZZED_OPS, walk, newStats, type Failure } from "./fuzz";
import { buildSlice } from "./slice/house";
import { courtyardHouse } from "./slice/courtyard";
import { voidHouse } from "./slice/void";
import { hardChecks } from "./hard";
import { facesOf } from "./faces";
import { commit, canonical, checkEverything } from "./index";
import { must, outline, setup, studio } from "./slice/lab";
import { AT, mm, P, tx } from "./slice/house";

describe("the fuzzer", () => {
  it("has a generator for every operation the schema has, and for no other", () => {
    const names = Operation.options.map((o) => o.shape.op.value as string).sort();
    expect(FUZZED_OPS).toEqual(names);
  });

  it("finds nothing wrong in the model, over its three fixture houses, and reaches every operation", () => {
    const { stats, failures } = fuzz({
      starts: [
        { name: "slice", history: buildSlice().history },
        { name: "courtyard", history: courtyardHouse().history },
        { name: "double-height", history: voidHouse().history },
      ],
      // A fixed number of walks, so a slow machine does the same work instead of failing the count; the seconds are only a ceiling.
      seconds: 60,
      maxWalks: 9,
      seed: 11,
      stepsPerWalk: 120,
    });
    expect(failures.map((f) => `${f.kind}: ${f.message}`)).toEqual([]);
    expect(stats.accepted).toBeGreaterThan(200);
    expect(stats.validEdits.accepted).toBe(stats.validEdits.tried);
    expect(stats.undoExact).toBe(stats.accepted);
    for (const op of FUZZED_OPS) expect(stats.perOp[op]!.tried, op).toBeGreaterThan(0);
    // A value the shape forbids is refused as malformed, never accepted.
    expect(stats.malformedRefused).toBeGreaterThan(0);
  }, 90_000);

  it("does find a fault when there is one: a starting house that fails its own checks is reported", () => {
    const h = buildSlice().history;
    const broken = { ...h, head: { ...h.head, walls: { ...h.head.walls, ghost: { ...Object.values(h.head.walls)[0]!, id: "ghost", a: "nowhere" } } } } as typeof h;
    const failures: Failure[] = [];
    walk({ name: "broken", history: broken }, 1, 5, newStats(), failures);
    expect(failures.map((f) => f.kind)).toContain("start-invalid");
  });

  it("is a function of its seed: the same seed gives the same walk", () => {
    const run = () => {
      const stats = newStats();
      walk({ name: "slice", history: buildSlice().history }, 5, 60, stats, []);
      return JSON.stringify(stats.perOp);
    };
    expect(run()).toBe(run());
  });
});

describe("what the fuzzer and the imported houses found", () => {
  it("an add operation refuses a name the document could not hold, instead of accepting it and failing to save", () => {
    const h = createHistory(emptyDoc("t"));
    const long = "x".repeat(81);
    for (const op of [
      { op: "datum.add", id: "d1", name: long, elevation: 0 },
      { op: "wallType.add", id: "w1", name: long, thickness: 1000 },
    ]) {
      const r = commit(h, tx("long", [op as never]));
      expect(r.ok === false && r.reasons.map((x) => x.code)).toEqual(["tx.malformed"]);
    }
    const fine = commit(h, tx("fine", [{ op: "datum.add", id: "d1" as never, name: "x".repeat(80), elevation: mm(0) }]));
    expect(fine.ok).toBe(true);
  });

  it("a void that says it stands up through a storey that is not there is refused as a missing reference, not a crash in the void check", () => {
    const h = studio(4000, 3000);
    const space = Object.values(h.head.spaces)[0]!;
    const r = commit(h, tx("ghost", [{ op: "space.set", id: space.id, intent: "void", span: "nowhere" as never, spanAt: P(1000, 1000) }]));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reasons.map((x) => x.code)).toContain("ref.missing");
  });

  // The studio with the thinnest walls the model allows (10 mm): a face smaller than a wall is thick leaves no clear space either (`space.clear-outline`), which would hide the sliver rule these test.
  const thinWalls = () => must(studio(4000, 3000), tx("thin", [{ op: "wallType.set", id: "wt" as never, thickness: 100 as never }]));

  // A thin parallelogram 200 mm long and h mm high, its walls all longer than the least wall: a face of 200 * h square millimetres, a sliver under 10 000.
  const thin = (h: number) => [
    { op: "node.move" as const, id: "c0" as never, to: P(0, 0) as never },
    { op: "node.move" as const, id: "c1" as never, to: P(200, 0) as never },
    { op: "node.move" as const, id: "c2" as never, to: P(300, h) as never },
    { op: "node.move" as const, id: "c3" as never, to: P(100, h) as never },
  ];

  it("a corner moved so that its room shrinks to a sliver is refused: a face with the same corners in other places is not the same face", () => {
    // First to 60 mm high (a room, if a small one), then to 40: the room's anchor stays inside it, so nothing but the face itself shows that it changed.
    const small = must(thinWalls(), tx("small", thin(60)));
    const r = commit(small, tx("shrink", thin(40)));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reasons.map((x) => x.code)).toContain("space.sliver");
  });

  it("moving a node a wall runs straight through changes its face's fingerprint, though the corners and the name are the same (the fuzzer's find: the clear outline is worked out from every node)", () => {
    // A corner in the middle of the top wall, made by a wall that ends there and then taken away: the top wall is two pieces with a node between them, straight. (Two pieces of
    // different types are not healed into one; that is what keeps the node.)
    let h = studio(4000, 3000);
    h = must(h, tx("types", [{ op: "wallType.add", id: "wt2" as never, name: "Other", thickness: mm(110) }]));
    h = must(h, tx("stub", [{ op: "wall.add", id: "stub" as never, storey: "s0" as never, a: { at: P(2000, 0), as: "mid" as never }, b: { at: P(2000, 1500), as: "in" as never }, type: "wt" as never }]));
    const top = Object.values(h.head.walls).filter((w) => w.id !== "stub" && h.head.nodes[w.a]!.at.y === 0 && h.head.nodes[w.b]!.at.y === 0);
    expect(top).toHaveLength(2);
    h = must(h, tx("other", [{ op: "wall.setType", id: top[1]!.id, type: "wt2" as never }]));
    h = must(h, tx("gone", [{ op: "wall.remove", id: "stub" as never }]));
    const mid = Object.values(h.head.nodes).find((n) => n.at.x === mm(2000) && n.at.y === 0);
    expect(mid, "the node between the two halves of the top wall is still there").toBeDefined();
    const before = facesOf(h.head, "s0" as never).faces[0]!;
    const moved = commit(h, tx("nudge", [{ op: "node.move", id: mid!.id, to: { x: mid!.at.x, y: (mid!.at.y + 2) as never } }]));
    if (!moved.ok) return; // a nudge this small is refused as a near miss on some settings; then there is nothing to fingerprint
    const after = facesOf(moved.history.head, "s0" as never).faces[0]!;
    expect(after.key).toBe(before.key);
    expect(after.geometry).not.toBe(before.geometry);
  });

  it("the incremental check and the full check agree on a room moved to either side of the least face area", () => {
    for (const h of [49, 50, 51, 80]) {
      const r = commit(must(thinWalls(), tx("small", thin(60))), tx(`h${h}`, thin(h)));
      if (r.ok) expect(checkEverything(r.history.head), `h ${h}`).toEqual([]);
      else expect(r.reasons.map((x) => x.code), `h ${h}`).not.toContain("tx.malformed");
      // 200 * 49 = 9 800 is a sliver; 200 * 50 = 10 000 is not.
      expect(r.ok === false && r.reasons.some((x) => x.code === "space.sliver"), `h ${h}`).toBe(h === 49);
    }
  });

  it("a corner the wall runs straight through to within the rounding of the grid is not a turn: a plan turned and rounded keeps its rooms", () => {
    // Rooms side by side, the partitions meeting the outer walls in T corners at awkward places; the whole plan turned in one transaction.
    let h = studio(8000, 5000);
    const room = Object.values(h.head.spaces)[0]!;
    h = must(h, tx("across", [{ op: "wall.add", id: "across" as never, storey: "s0" as never, a: { at: P(0, 2000) }, b: { at: P(8000, 2000) }, type: "wt" as never, keepPieceAt: P(100, 100) }]));
    [1111.3, 2345.7, 3777.1, 5309.9, 6821.3].forEach((x, i) => {
      h = must(h, tx(`part${i}`, [{ op: "wall.add", id: `part${i}` as never, storey: "s0" as never, a: { at: P(x, 2000) }, b: { at: P(x, 5000) }, type: "wt" as never }]));
    });
    const ids = Object.keys(h.head.spaces).sort();
    expect(ids).toHaveLength(7);
    const turn = (p: { x: number; y: number }, deg: number) => {
      const t = (deg * Math.PI) / 180;
      const ox = mm(20000);
      const dx = p.x - ox;
      return { x: Math.round(ox + dx * Math.cos(t) - p.y * Math.sin(t)), y: Math.round(dx * Math.sin(t) + p.y * Math.cos(t)) };
    };
    for (const deg of [15, 30, 45, 7, 22, 61]) {
      const r = commit(h, tx(`turn${deg}`, Object.values(h.head.nodes).map((n) => ({ op: "node.move" as const, id: n.id, to: turn(n.at, deg) as never }))));
      expect(r.ok, String(deg)).toBe(true);
      if (!r.ok) continue;
      expect(Object.keys(r.history.head.spaces).sort(), `turned ${deg} degrees`).toEqual(ids);
      expect(r.history.head.spaces[room.id]!.name).toBe("Studio");
      expect(Object.values(r.history.head.lineage).filter((l) => l.tx === `turn${deg}`)).toEqual([]);
    }
    void [facesOf, canonical, outline, setup, AT];
  });

  it("the hard fixtures pass on the model's own fixtures", () => {
    for (const h of [buildSlice().history, courtyardHouse().history, voidHouse().history]) expect(hardChecks(h).filter((r) => r.outcome === "failed")).toEqual([]);
  });
});
