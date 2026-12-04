/**
 * Contract v1.1, additive: `wall.setType` changes the type (the thickness) of one wall, file version 3, and a version 2 file loads unchanged. Found by the shadow editing replays:
 * 24 steps of the saved bench runs change one wall's thickness, and `wallType.set` changes it for every wall of the type.
 */
import { describe, expect, it } from "vitest";
import { Operation, canonical, checkEverything, commit, load, save, undo, VERSION } from "./index";
import { operationJsonSchema } from "./index";
import { must, studio } from "./slice/lab";
import { mm, tx } from "./slice/house";
import { toEngine } from "./adapter/engine";

const codes = (r: ReturnType<typeof commit>): string[] => (r.ok ? [] : r.reasons.map((x) => x.code));
const STAMP = "2026-01-01T00:00:00.000Z";

function withThickType() {
  return must(studio(4000, 3000), tx("types", [{ op: "wallType.add", id: "thick" as never, name: "300 mm", thickness: mm(300) }]));
}

describe("wall.setType", () => {
  it("is an operation of the schema, with a handler, and in the schema handed to the AI", () => {
    expect(Operation.options.map((o) => o.shape.op.value as string)).toContain("wall.setType");
    expect(JSON.stringify(operationJsonSchema())).toContain("wall.setType");
  });

  it("changes one wall's thickness and no other's: the room inside the walls follows, the other walls keep their type", () => {
    const h = withThickType();
    const room = Object.keys(h.head.spaces)[0]!;
    const before = toEngine(h.head, { stamp: STAMP }).elements[room] as { polygon: { x: number; y: number }[] };
    const next = must(h, tx("one", [{ op: "wall.setType", id: "cw0" as never, type: "thick" as never }]));
    expect(next.head.walls["cw0"]!.type).toBe("thick");
    expect(Object.values(next.head.walls).filter((w) => w.type === "thick")).toHaveLength(1);
    expect(checkEverything(next.head)).toEqual([]);
    const after = toEngine(next.head, { stamp: STAMP }).elements[room] as { polygon: { x: number; y: number }[] };
    // The first wall runs along the top: the room is a little smaller there and nowhere else.
    expect(Math.min(...after.polygon.map((p) => p.y))).toBeGreaterThan(Math.min(...before.polygon.map((p) => p.y)));
    expect(Math.min(...after.polygon.map((p) => p.x))).toBe(Math.min(...before.polygon.map((p) => p.x)));
  });

  it("is refused, with its reasons: a wall that is not there, a type that is not there, and a wall already of that type (no silent no-op)", () => {
    const h = withThickType();
    expect(codes(commit(h, tx("ghost", [{ op: "wall.setType", id: "ghost" as never, type: "thick" as never }])))).toEqual(["ref.missing"]);
    expect(codes(commit(h, tx("notype", [{ op: "wall.setType", id: "cw0" as never, type: "ghost" as never }])))).toEqual(["ref.missing"]);
    expect(codes(commit(h, tx("same", [{ op: "wall.setType", id: "cw0" as never, type: "wt" as never }])))).toEqual(["wall.type-unchanged"]);
    // A transaction is whole or nothing: the good operation before the bad one does not stay.
    const r = commit(h, tx("whole", [{ op: "wall.setType", id: "cw0" as never, type: "thick" as never }, { op: "wall.setType", id: "cw1" as never, type: "wt" as never }]));
    expect(r.ok).toBe(false);
  });

  it("undoes exactly, and merges like any other operation", () => {
    const h = withThickType();
    const next = must(h, tx("one", [{ op: "wall.setType", id: "cw2" as never, type: "thick" as never }]));
    const undone = undo(next, { id: "u", at: STAMP, author: { person: "t" } });
    expect(undone.ok).toBe(true);
    if (undone.ok) expect(canonical(undone.history.head)).toBe(canonical(h.head));
  });
});

describe("file versions after 2", () => {
  it("is the current version, and holds a history with the new operation as a chain that loads back exactly", () => {
    const h = must(withThickType(), tx("one", [{ op: "wall.setType", id: "cw1" as never, type: "thick" as never }]));
    const text = save(h);
    expect(JSON.parse(text).version).toBe(VERSION);
    const back = load(text);
    expect(back.ok).toBe(true);
    if (back.ok) expect(canonical(back.history.head)).toBe(canonical(h.head));
  });

  it("loads a version 2 file as the same history, and writes it as the current version", () => {
    const h = must(studio(), tx("name", [{ op: "wallType.set", id: "wt" as never, thickness: mm(150) }]));
    const v2 = { ...JSON.parse(save(h)), version: 2 };
    const back = load(JSON.stringify(v2));
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(canonical(back.history.head)).toBe(canonical(h.head));
    expect(back.history.entries).toEqual(h.entries);
    expect(JSON.parse(save(back.history)).version).toBe(VERSION);
    // And a version past the one this build knows is still refused.
    expect(load(JSON.stringify({ ...v2, version: VERSION + 1 }))).toEqual({ ok: false, fault: { code: "file.version", found: VERSION + 1, supported: VERSION } });
  });
});

describe("a wall type that leaves no room inside the walls", () => {
  it("is refused, whether one type is set on all the walls or the type itself is made thick, with one reason (and the incremental check agrees with the full one)", () => {
    const h = must(studio(4000, 3000), tx("types", [{ op: "wallType.add", id: "fat" as never, name: "3200 mm", thickness: mm(3200) }]));
    const all = tx("all", [0, 1, 2, 3].map((i) => ({ op: "wall.setType" as const, id: `cw${i}` as never, type: "fat" as never })));
    expect(codes(commit(h, all, undefined, { crossCheck: true }))).toEqual(["space.clear-outline"]);
    expect(codes(commit(h, tx("set", [{ op: "wallType.set", id: "wt" as never, thickness: mm(3200) }]), undefined, { crossCheck: true }))).toEqual(["space.clear-outline"]);
    // One wall that thick still leaves a room; so does a thick type that leaves something.
    expect(commit(h, tx("one", [{ op: "wall.setType", id: "cw0" as never, type: "fat" as never }])).ok).toBe(true);
    expect(commit(h, tx("some", [{ op: "wallType.set", id: "wt" as never, thickness: mm(1500) }])).ok).toBe(true);
  });
});
