import { describe, expect, it } from "vitest";
import { applyPatch, canonical, commit, createHistory, docAt, redo, replay, undo, verifyChain, type Entry } from "./index";
import { redoStack, undoStack } from "./history";
import { emptyDoc } from "./document";
import { AT, P, mm, sliceTransactions, tx } from "./slice/house";
import { must, studio } from "./slice/lab";
import { buildSlice } from "./slice/house";

const who = { id: "u", at: AT, author: { person: "owner" } } as const;

describe("undo is exact", () => {
  it("undoing every transaction of the slice house, one by one, passes through every earlier document exactly and ends at nothing", () => {
    const { history } = buildSlice();
    let h = history;
    for (let n = history.entries.length; n >= 1; n--) {
      const r = undo(h, { ...who, id: `undo${n}` });
      expect(r.ok, `undo ${n}`).toBe(true);
      if (!r.ok) return;
      h = r.history;
      expect(canonical(h.head), `after undoing entry ${n}`).toBe(canonical(docAt(history, n - 1)));
    }
    expect(canonical(h.head)).toBe(canonical(history.genesis));
  });

  it("redo puts back exactly what undo took out", () => {
    const { history } = buildSlice();
    const u = undo(history, { ...who, id: "u1" });
    if (!u.ok) throw new Error("undo failed");
    const r = redo(u.history, { id: "r1", at: AT, author: { person: "owner" } });
    expect(r.ok && canonical(r.history.head)).toBe(canonical(history.head));
  });

  it("redo can be asked more than once: undo twice, redo twice puts both back, and a third redo has nothing to put back (a redo is not itself put back by the next one)", () => {
    const base = studio();
    const id = Object.keys(base.head.spaces)[0]! as never;
    const a = must(base, tx("a", [{ op: "space.set", id, name: "Den", use: "study", intent: "covered" }]));
    const b = must(a, tx("b", [{ op: "space.set", id, name: "Library", use: "study", intent: "covered" }]));
    const step = (h: typeof b, f: typeof undo, n: string) => {
      const r = f(h, { id: n, at: AT, author: { person: "owner" } });
      if (!r.ok) throw new Error(`${n}: ${r.reasons.map((x) => x.code).join(",")}`);
      return r.history;
    };
    const u2 = step(step(b, undo, "u1"), undo, "u2");
    expect(canonical(u2.head)).toBe(canonical(base.head));
    const r2 = step(step(u2, redo, "r1"), redo, "r2");
    expect(canonical(r2.head)).toBe(canonical(b.head));
    expect(redo(r2, { id: "r3", at: AT, author: { person: "owner" } }).ok).toBe(false);
    // and the two stacks say the same
    expect(undoStack(r2).map((e) => e.seq)).toEqual(b.entries.map((e) => e.seq));
    expect(redoStack(r2)).toEqual([]);
    expect(redoStack(u2)).toHaveLength(2);
    expect(undoStack(u2)).toHaveLength(base.entries.length);
  });

  it("is appended to the history, never a rewind: the entries only grow, and replay agrees with the head", () => {
    const { history } = buildSlice();
    const u = undo(history, { ...who, id: "u2" });
    if (!u.ok) throw new Error("undo failed");
    expect(u.history.entries).toHaveLength(history.entries.length + 1);
    expect(u.history.entries.slice(0, history.entries.length)).toEqual(history.entries);
    const again = replay(u.history.genesis, u.history.entries);
    expect(again.ok && canonical(again.doc)).toBe(canonical(u.history.head));
  });

  it("is refused when a later edit touched the same thing, and names it", () => {
    const base = studio();
    const a = must(base, tx("a", [{ op: "space.set", id: Object.keys(base.head.spaces)[0]! as never, name: "Den", use: "study", intent: "covered" }]));
    const b = must(a, tx("b", [{ op: "space.set", id: Object.keys(base.head.spaces)[0]! as never, name: "Library", use: "study", intent: "covered" }]));
    const r = undo(b, { ...who, seq: 4 });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reasons.map((x) => x.code)).toEqual(["undo.conflict"]);
    expect(!r.ok && r.reasons[0]!.at).toMatch(/^spaces\//);
  });

  it("goes back past an unrelated later edit without disturbing it", () => {
    const base = studio();
    const a = must(base, tx("a", [{ op: "datum.add", id: "d_x" as never, name: "X", elevation: mm(100) }]));
    const b = must(a, tx("b", [{ op: "datum.add", id: "d_y" as never, name: "Y", elevation: mm(200) }]));
    const r = undo(b, { ...who, seq: 4 });
    expect(r.ok && Object.keys(r.history.head.datums).sort()).toEqual(["d0", "d1", "d_y"]);
  });

  it("says plainly when there is nothing to undo", () => {
    const r = undo(createHistory(emptyDoc("x")), who);
    expect(!r.ok && r.reasons.map((x) => x.code)).toEqual(["undo.nothing"]);
  });
});

describe("the history is the document", () => {
  it("rebuilds the head from the genesis and the entries alone, checking every step", () => {
    const { history } = buildSlice();
    const r = replay(history.genesis, history.entries);
    expect(r.ok && canonical(r.doc)).toBe(canonical(history.head));
  });

  it("notices a changed entry: a patch that no longer fits, or a chain that no longer holds together", () => {
    const { history } = buildSlice();
    const entries = history.entries.map((e) => ({ ...e })) as Entry[];
    entries[3] = { ...entries[3]!, digest: "0000000000000000" } as Entry;
    expect(verifyChain(history.base, entries)).toEqual({ ok: false, seq: 4, why: "digest" });
    const dropped = history.entries.filter((e) => e.seq !== 2);
    expect(verifyChain(history.base, dropped).ok).toBe(false);
    expect(replay(history.genesis, dropped).ok).toBe(false);
    expect(verifyChain(history.base, history.entries)).toEqual({ ok: true });
  });

  it("applies a patch only where the document still holds what the patch expects", () => {
    const h = studio();
    const e = h.entries[0]!;
    const twice = applyPatch(h.head, e.patch);
    expect(twice.ok).toBe(false);
  });

  it("gives the same entries for the same transactions run twice, byte for byte", () => {
    const run = () => {
      let h = createHistory(emptyDoc("Slice house"));
      for (const t of sliceTransactions()) h = must(h, t);
      return h;
    };
    expect(canonical(run().entries)).toBe(canonical(run().entries));
  });

  it("takes time from the transaction, never from the clock", () => {
    const h = studio();
    const t = tx("timed", [{ op: "datum.add", id: "d_t" as never, name: "T", elevation: mm(5) }]);
    const r = commit(h, { ...t, at: "2001-02-03T04:05:06.000Z" });
    expect(r.ok && r.entry.kind === "tx" && r.entry.tx.at).toBe("2001-02-03T04:05:06.000Z");
    void P;
  });
});
