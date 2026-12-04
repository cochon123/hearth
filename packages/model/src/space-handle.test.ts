/**
 * Contract v1.2, additive: a transaction can name a space it makes. Spaces exist once all of a transaction's operations have run, so `space.set` takes `where` (a storey and a point) in
 * place of `id`, and `roof.set` takes the same in its `spaces`: "the space standing there when the operations have run". File version 4; versions 2 and 3 load unchanged.
 */
import { describe, expect, it } from "vitest";
import { Operation, VERSION, applyTransaction, canonical, checkEverything, commit, load, operationJsonSchema, save, undo } from "./index";
import { must, studio } from "./slice/lab";
import { P, mm, tx } from "./slice/house";
import { VOID, voidHouse } from "./slice/void";

const codes = (r: ReturnType<typeof commit>): string[] => (r.ok ? [] : r.reasons.map((x) => x.code));
const AT = "2026-01-01T00:00:00.000Z";

/** A wall across the studio, splitting its room in two: the piece with the point keeps the room's name. */
const across = { op: "wall.add" as const, id: "across" as never, storey: "s0" as never, a: { at: P(2000, 0) }, b: { at: P(2000, 3000) }, type: "wt" as never, keepPieceAt: P(500, 1500) };

describe("space.set with where", () => {
  it("names the space a wall makes, in the transaction that makes it: one entry, one undo", () => {
    const h = studio(4000, 3000);
    const r = must(h, tx("split", [across, { op: "space.set", where: { storey: "s0" as never, at: P(3000, 1500) }, name: "Right", use: "bedroom", intent: "covered" }]));
    expect(r.entries).toHaveLength(h.entries.length + 1);
    expect(Object.values(r.head.spaces).map((s) => s.name).sort()).toEqual(["Right", "Studio"]);
    expect(checkEverything(r.head)).toEqual([]);
    const undone = undo(r, { id: "u", at: AT, author: { person: "t" } });
    expect(undone.ok).toBe(true);
    if (undone.ok) expect(canonical(undone.history.head)).toBe(canonical(h.head));
  });

  it("is the same space whichever point in its face is given, and a place where no space stands is refused with its reason", () => {
    const h = studio(4000, 3000);
    const at = (x: number, y: number) => must(h, tx("one", [across, { op: "space.set", where: { storey: "s0" as never, at: P(x, y) }, name: "Right" }]));
    expect(canonical(at(2500, 500).head)).toBe(canonical(at(3900, 2900).head));
    expect(codes(commit(h, tx("out", [across, { op: "space.set", where: { storey: "s0" as never, at: P(9000, 9000) }, name: "Nowhere" }])))).toEqual(["space.handle-missing"]);
    expect(codes(commit(h, tx("storey", [{ op: "space.set", where: { storey: "ghost" as never, at: P(1000, 1000) }, name: "x" }])))).toEqual(["ref.missing"]);
  });

  it("is a space or a place, never both and never neither", () => {
    const h = studio(4000, 3000);
    const space = Object.keys(h.head.spaces)[0]!;
    expect(codes(commit(h, tx("both", [{ op: "space.set", id: space as never, where: { storey: "s0" as never, at: P(1000, 1000) }, name: "x" }])))).toEqual(["tx.malformed"]);
    expect(codes(commit(h, tx("neither", [{ op: "space.set", name: "x" }])))).toEqual(["tx.malformed"]);
    expect(Operation.safeParse({ op: "space.set", id: space, name: "x" }).success).toBe(true);
  });

  it("is deterministic and whole-or-nothing: a bad later operation leaves nothing, and the same transaction gives the same document", () => {
    const h = studio(4000, 3000);
    const ops = [across, { op: "space.set" as const, where: { storey: "s0" as never, at: P(3000, 1500) }, name: "Right" }];
    expect(canonical(must(h, tx("same", ops)).head)).toBe(canonical(must(h, tx("same", ops)).head));
    const r = commit(h, tx("whole", [...ops, { op: "wall.remove", id: "ghost" as never }]));
    expect(r.ok).toBe(false);
    // The named space was in the draft only: the document is as it was.
    const applied = applyTransaction(h.head, tx("whole2", ops));
    expect(applied.ok).toBe(true);
    expect(Object.keys(h.head.spaces)).toHaveLength(1);
  });

  it("is in the schema handed to the AI", () => {
    const text = JSON.stringify(operationJsonSchema());
    expect(text).toContain("where");
  });
});

describe("space.set with where, on a void", () => {
  it("names a void from the storey it stands up into: the place is also where the void stands by its span anchor", () => {
    const { history, living } = voidHouse();
    const was = history.head.spaces[living]!;
    expect(was.span).toBe("s_upper");
    // A point inside the void's footprint on the upper storey (the gallery's hole): the space standing there is the living room.
    const r = must(history, tx("name", [{ op: "space.set", where: { storey: "s_upper" as never, at: P((VOID.x0 + VOID.x1) / 2, (VOID.y0 + VOID.y1) / 2) }, name: "Great room" }]));
    expect(r.head.spaces[living]!.name).toBe("Great room");
    // A place on the upper storey where nothing stands is still refused.
    expect(codes(commit(history, tx("none", [{ op: "space.set", where: { storey: "s_upper" as never, at: P(9000, 9000) }, name: "x" }])))).toEqual(["space.handle-missing"]);
  });
});

describe("roof.set with places", () => {
  it("covers a space the same transaction makes", () => {
    const h = must(studio(4000, 3000), tx("roof", [{ op: "roof.set", id: "roof" as never, storey: "s0" as never, form: "gable", pitch: 300 as never, overhang: mm(450) }]));
    const r = must(h, tx("split", [across, { op: "space.set", where: { storey: "s0" as never, at: P(3000, 1500) }, name: "Right" }, { op: "roof.set", id: "roof" as never, storey: "s0" as never, form: "gable", pitch: 300 as never, overhang: mm(450), spaces: [Object.keys(h.head.spaces)[0]!, { storey: "s0" as never, at: P(3000, 1500) }] as never }]));
    expect(r.head.roofs["roof"]!.spaces).toHaveLength(2);
    expect(checkEverything(r.head)).toEqual([]);
  });
});

describe("what a place names is checked like anything else", () => {
  it("a roof set over a place is held to the same limits (the fuzzer's find: the pitch check had already run)", () => {
    const h = studio(4000, 3000);
    const space = Object.keys(h.head.spaces)[0]!;
    const roof = (spaces: unknown, id: string) => tx(id, [{ op: "roof.set", id: "roof" as never, storey: "s0" as never, form: "hip", pitch: 10000 as never, overhang: mm(450), spaces: spaces as never }]);
    expect(codes(commit(h, roof([space], "byid")))).toEqual(["roof.pitch"]);
    expect(codes(commit(h, roof([{ storey: "s0", at: P(1000, 1000) }], "byplace")))).toEqual(["roof.pitch"]);
  });
});

describe("file version 4", () => {
  it("is the version written, a history that uses a place loads back exactly, and versions 2 and 3 load as the same history", () => {
    const h = must(studio(4000, 3000), tx("split", [across, { op: "space.set", where: { storey: "s0" as never, at: P(3000, 1500) }, name: "Right" }]));
    expect(VERSION).toBeGreaterThanOrEqual(4);
    const text = save(h);
    expect(JSON.parse(text).version).toBe(VERSION);
    const back = load(text);
    expect(back.ok).toBe(true);
    if (back.ok) expect(canonical(back.history.head)).toBe(canonical(h.head));
    const older = must(studio(), tx("name", [{ op: "wallType.set", id: "wt" as never, thickness: mm(150) }]));
    for (const v of [2, 3]) {
      const file = { ...JSON.parse(save(older)), version: v };
      const loaded = load(JSON.stringify(file));
      expect(loaded.ok, `version ${v}`).toBe(true);
      if (loaded.ok) {
        expect(canonical(loaded.history.head)).toBe(canonical(older.head));
        expect(loaded.history.entries).toEqual(older.entries);
        expect(JSON.parse(save(loaded.history)).version).toBe(VERSION);
      }
    }
    expect(load(JSON.stringify({ ...JSON.parse(text), version: VERSION + 1 }))).toEqual({ ok: false, fault: { code: "file.version", found: VERSION + 1, supported: VERSION } });
  });
});
