/**
 * What would make the compile incremental: the keys the model announces for a patch (`invalidated`), widened by the compiler's own knowledge of its neighbours
 * (`dirtyKeys`). The claim to test is the one an incremental compile stands on: every product that is different after an edit is among the products announced, so
 * taking the rest from the compile before is exact. Each edit below is a real transaction on a slice house; the test compiles before and after and compares.
 */
import { describe, expect, it } from "vitest";
import { commit, invalidated } from "@hearth/model";
import { canonicalText, changedKeys, compile, compileFull, compileIncremental } from "./index";
import { dirtyKeys } from "./invalidate";
import { loadHouse } from "./houses";
import { EDITS } from "../scripts/edits";

describe("the keys announced for an edit cover everything the edit changes", () => {
  for (const e of EDITS) {
    it(e.name, () => {
      const before = loadHouse(e.house);
      const r = commit(before, e.tx(before));
      expect(r.ok, JSON.stringify(!r.ok && r.reasons)).toBe(true);
      if (!r.ok) return;
      const a = compile(before.head);
      const b = compile(r.history.head);
      const changed = changedKeys(a, b);
      const dirty = dirtyKeys(r.history.head, before.head, r.entry.patch);
      // an edit that is known to move something must show it, and the announcement must have it
      for (const k of e.mustChange ?? []) {
        expect(changed.has(k), `${k} should change`).toBe(true);
        expect(dirty.has(k), `${k} should be announced`).toBe(true);
      }
      // and the incremental compile of it is the whole compile, to the byte
      const inc = compileIncremental(compileFull(before.head), r.history.head, r.entry.patch);
      expect(canonicalText(inc.building)).toBe(canonicalText(b));
      const missed = [...changed].filter((k) => !dirty.has(k));
      expect(missed, `changed but not announced: ${missed.join(", ")}`).toEqual([]);
      // and the announcement is not "everything" for an edit that is local
      const all = new Set([...a.walls, ...a.joins, ...a.rooms, ...a.floors, ...a.roofs, ...a.stairs].map((p) => p.key));
      if (e.name === "a window is added" || e.name === "a door is moved along its wall") expect(dirty.size).toBeLessThan(all.size / 2);
      void invalidated;
    });
  }
});

describe("a rename rebuilds the label and nothing else", () => {
  it("only `labels/<storey>` changes, only it is rebuilt, and dirtyKeys is the model's map", () => {
    const before = loadHouse("slice");
    const living = Object.values(before.head.spaces).find((s) => s.name === "Living room")!.id;
    const r = commit(before, { id: "ren", at: "2026-11-12T10:00:00.000Z", author: { person: "t" }, ops: [{ op: "space.set", id: living, name: "Lounge" }] } as never);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const a = compile(before.head);
    const b = compile(r.history.head);
    expect([...changedKeys(a, b)]).toEqual(["labels/s_ground"]);
    const inc = compileIncremental(compileFull(before.head), r.history.head, r.entry.patch);
    expect(inc.rebuilt).toEqual(["labels/s_ground"]);
    expect([...dirtyKeys(r.history.head, before.head, r.entry.patch)].sort()).toEqual([...invalidated(r.history.head, before.head, r.entry.patch)].filter((k) => k !== "adapter/engine").sort());
  });
});
