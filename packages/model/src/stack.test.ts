/**
 * Contract v1.3, additive: `stack.set` (where a stack stands, how wide it is) and `stack.remove`. Found by the shadow editing, which could follow a stack added to the old house and
 * nothing else done to one. File version 5; versions 2, 3 and 4 load unchanged.
 */
import { describe, expect, it } from "vitest";
import { Operation, VERSION, canonical, checkEverything, commit, load, operationJsonSchema, save, undo } from "./index";
import { buildSlice, drainTx, mm, P, tx } from "./slice/house";

const codes = (r: ReturnType<typeof commit>): string[] => (r.ok ? [] : r.reasons.map((x) => x.code));
const AT = "2026-01-01T00:00:00.000Z";

describe("stack.set and stack.remove", () => {
  it("are operations of the schema and in the schema handed to the AI", () => {
    const names = Operation.options.map((o) => o.shape.op.value as string);
    expect(names).toEqual(expect.arrayContaining(["stack.set", "stack.remove"]));
    expect(JSON.stringify(operationJsonSchema())).toContain("stack.remove");
  });

  it("change a stack's width or place, with the checks run again, and undo exactly", () => {
    const { history } = buildSlice();
    const wide = commit(history, tx("wide", [{ op: "stack.set", id: "stack_main" as never, diameter: mm(150) }]));
    expect(wide.ok).toBe(true);
    if (!wide.ok) return;
    expect(wide.history.head.stacks["stack_main"]!.diameter).toBe(mm(150));
    expect(wide.history.head.stacks["stack_main"]!.at).toEqual(history.head.stacks["stack_main"]!.at);
    expect(checkEverything(wide.history.head)).toEqual([]);
    const moved = commit(history, tx("moved", [{ op: "stack.set", id: "stack_main" as never, at: P(8800, 6700) }]));
    expect(moved.ok && moved.history.head.stacks["stack_main"]!.at).toEqual(P(8800, 6700));
    const undone = undo(wide.history, { id: "u", at: AT, author: { person: "t" } });
    expect(undone.ok && canonical(undone.history.head)).toBe(canonical(history.head));
  });

  it("stack.set is refused with its reasons: a stack that is not there, and nothing changed (no silent no-op)", () => {
    const { history } = buildSlice();
    expect(codes(commit(history, tx("ghost", [{ op: "stack.set", id: "ghost" as never, diameter: mm(150) }])))).toEqual(["ref.missing"]);
    expect(codes(commit(history, tx("same", [{ op: "stack.set", id: "stack_main" as never, diameter: mm(100) }])))).toEqual(["stack.unchanged"]);
    expect(codes(commit(history, tx("nothing", [{ op: "stack.set", id: "stack_main" as never }])))).toEqual(["stack.unchanged"]);
  });

  it("stack.remove takes a stack nothing is joined to away, and refuses one a run is joined to, counting them", () => {
    const { history } = buildSlice();
    const bare = commit(history, tx("bare", [{ op: "stack.remove", id: "stack_main" as never }]));
    expect(bare.ok).toBe(true);
    const piped = commit(history, drainTx("drain", mm(30)));
    expect(piped.ok).toBe(true);
    if (!piped.ok) return;
    const r = commit(piped.history, tx("held", [{ op: "stack.remove", id: "stack_main" as never }]));
    expect(codes(r)).toEqual(["stack.in-use"]);
    expect(!r.ok && r.reasons[0]!.params).toEqual({ runs: 1 });
    expect(codes(commit(piped.history, tx("ghost", [{ op: "stack.remove", id: "ghost" as never }])))).toEqual(["ref.missing"]);
    // The run first, then the stack, in one transaction.
    expect(commit(piped.history, tx("both", [{ op: "run.remove", id: "run_toilet" as never }, { op: "stack.remove", id: "stack_main" as never }])).ok).toBe(true);
  });
});

describe("file version 6 (as written since v1.4), read from versions 2 to 5", () => {
  it("is the version written, and versions 2, 3, 4 and 5 load as the same history", () => {
    const { history } = buildSlice();
    const h = commit(history, tx("wide", [{ op: "stack.set", id: "stack_main" as never, diameter: mm(150) }]));
    expect(h.ok).toBe(true);
    if (!h.ok) return;
    expect(VERSION).toBeGreaterThanOrEqual(11);
    expect(JSON.parse(save(h.history)).version).toBe(VERSION);
    for (const v of [2, 3, 4, 5, 6]) {
      const loaded = load(JSON.stringify({ ...JSON.parse(save(history)), version: v }));
      expect(loaded.ok, `version ${v}`).toBe(true);
      if (loaded.ok) {
        expect(canonical(loaded.history.head)).toBe(canonical(history.head));
        expect(JSON.parse(save(loaded.history)).version).toBe(VERSION);
      }
    }
    const back = load(save(h.history));
    expect(back.ok && canonical(back.history.head)).toBe(canonical(h.history.head));
  });
});
