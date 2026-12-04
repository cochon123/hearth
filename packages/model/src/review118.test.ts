/**
 * The review of PR 118 (pipes, contract v1.7 and v1.8), one test for each thing it found that the model itself holds: a pipe is never joined to a fixture the shape does not have (3), a version 8 house
 * that holds a pipe version 9 refuses is repaired in the open (4), a logged break keeps the house's name (7), and the digest of a tapped pipe is small however many pipes tap it (8).
 */
import { describe, expect, it } from "vitest";
import { isPlumbingRun } from "@hearth/engine/src/systems/plumbing/elements";
import { canonical, checkEverything, commit, load, replay, save, type Entry, type History } from "./index";
import { runsLeftOut, unknownCatalogueIds } from "./catalogue";
import { toEngine, STAMP } from "./adapter";
import { patchBetween } from "./document";
import { furnishInputs } from "./furnish";
import { digest } from "./hash";
import { createHistory, seal, tip } from "./history";
import { must, studio } from "./slice/lab";
import { AT, mm, P, tx } from "./slice/house";

function plumbed(): History {
  let h = studio(6000, 4000);
  h = must(h, tx("fx", [
    { op: "fixture.add", id: "wh" as never, storey: "s0" as never, kind: "water-heater", at: P(500, 500), traits: { fuel: "gas", venting: "direct-vent" } },
    { op: "fixture.add", id: "lav" as never, storey: "s0" as never, kind: "lavatory", at: P(3000, 1000) },
    { op: "fixture.add", id: "wc" as never, storey: "s0" as never, kind: "toilet", at: P(4500, 1000) },
    { op: "datum.add", id: "d_low" as never, name: "Low", elevation: mm(-1800) },
    { op: "datum.add", id: "d_high" as never, name: "High", elevation: mm(5400) },
    { op: "stack.add", id: "stk" as never, at: P(5500, 3500), from: "d_low" as never, to: "d_high" as never, diameter: mm(100) },
  ]));
  return h;
}
const pipe = (id: string, system: string, from: unknown, to: unknown, extra: Record<string, unknown> = {}) =>
  tx(id, [{ op: "run.add", id: id as never, system: system as never, from: from as never, to: to as never, path: [], drop: 0 as never, diameter: mm(20), material: "PEX", ...extra } as never]);

describe("review of PR 118", () => {
  it("3. a pipe with an end on a fixture the shape does not have is left out of it and listed, and never joined to the fixture that stands near", () => {
    let h = plumbed();
    // a grease trap (a kind the catalogue does not have) stands where the toilet is, nearly: the pipe ends at the trap's place
    h = must(h, tx("gt", [{ op: "fixture.add", id: "gt" as never, storey: "s0" as never, kind: "grease-trap", at: P(4500, 1100) }]));
    h = must(h, pipe("cold1", "supply-cold", { fixture: "wh", port: "cold" }, { fixture: "gt", port: "inlet" }, { path: [P(2000, 600), P(4500, 1100)] }));
    const house = toEngine(h.head, { stamp: STAMP });
    expect(Object.values(house.elements).filter(isPlumbingRun).map((e) => e.id)).toEqual([]);
    expect(runsLeftOut(h.head)).toEqual([{ code: "run.left-out", at: "runs/cold1", id: "gt" }]);
    expect(unknownCatalogueIds(h.head)).toContainEqual({ code: "run.left-out", at: "runs/cold1", id: "gt" });
    // a pipe between fixtures it knows is drawn as before
    const ok = must(h, pipe("cold2", "supply-cold", { fixture: "wh", port: "cold" }, { fixture: "lav", port: "cold" }));
    expect(Object.values(toEngine(ok.head, { stamp: STAMP }).elements).filter(isPlumbingRun).map((e) => e.id)).toEqual(["cold2"]);
  });

  it("4. a version 8 file with a supply pipe on a stack loads: the end is left open where it was, in one logged break after the history, with the repair written to the losses", () => {
    let h = plumbed();
    h = must(h, pipe("vent1", "drain", { fixture: "lav", port: "drain" }, { stack: "stk", storey: "s0" }, { diameter: mm(50), drop: mm(100) as never, path: [P(3000, 2000)] }));
    const data = JSON.parse(save(h));
    // as a version 8 file would hold it: the pipe carries cold water and ends on the stack (version 8 judged drains only)
    const entry = data.entries.at(-1);
    const bad = (run: Record<string, unknown>): Record<string, unknown> => ({ ...run, system: "supply-cold", from: { fixture: "wh", port: "cold" } });
    entry.patch[0].after = bad(entry.patch[0].after);
    const { digest: _gone, ...unsealed } = entry;
    void _gone;
    const sealed = seal(unsealed);
    data.entries[data.entries.length - 1] = sealed;
    const head = data.snapshots.at(-1);
    head.doc.runs.vent1 = bad(head.doc.runs.vent1);
    head.digest = digest(head.doc);
    data.head = head.digest;
    data.version = 8;
    const before = data.entries.length;
    const loaded = load(JSON.stringify(data), { verify: "full" });
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.fault));
    const after = loaded.history;
    // the house is one version 9 accepts, and can be edited
    expect(checkEverything(after.head)).toEqual([]);
    expect(commit(after, tx("mv", [{ op: "fixture.move", id: "wc" as never, at: P(4400, 1000) }])).ok).toBe(true);
    // the history is intact, and one logged break follows it
    expect(after.entries).toHaveLength(before + 1);
    expect(after.entries.slice(0, before)).toEqual(data.entries);
    expect(after.entries.at(-1)).toMatchObject({ kind: "break", why: "file.migrated" });
    const run = after.head.runs["vent1"]!;
    expect(run.to).toEqual({ open: true });
    expect(run.path.at(-1)).toEqual(after.head.stacks["stk"]!.at);
    expect(run.storey).toBe("s0");
    // what was done is said, and a saved copy of the repaired house loads as it is
    expect(after.losses).toContainEqual(expect.objectContaining({ code: "run.migrated", at: "runs/vent1" }));
    const again = load(save(after), { verify: "full" });
    expect(again.ok && canonical(again.history.head)).toBe(canonical(after.head));
  });

  it("7. a logged break keeps the house's name: in memory, replayed from the genesis, and in a saved file", () => {
    const h = createHistory(studio(4000, 3000).head);
    const renamed = { ...h.head, name: "A new name" };
    const entry = seal({ kind: "break" as const, seq: 1, parent: tip(h), id: "brk0", at: AT, why: "uncovered", patch: patchBetween(h.head, renamed), name: renamed.name });
    const broken: History = { ...h, entries: [entry], head: renamed };
    const replayed = replay(broken.genesis, broken.entries);
    expect(replayed.ok && replayed.doc.name).toBe("A new name");
    expect(replayed.ok && canonical(replayed.doc)).toBe(canonical(broken.head));
    const back = load(save(broken), { verify: "full" });
    expect(back.ok && back.history.head.name).toBe("A new name");
    expect(back.ok && canonical(back.history.head)).toBe(canonical(broken.head));
    // a break that did not rename the house says nothing of its name
    const plain = seal({ kind: "break" as const, seq: 1, parent: tip(h), id: "brk1", at: AT, why: "uncovered", patch: [] });
    expect((plain as Entry & { name?: string }).name).toBeUndefined();
  });

  it("8. the inputs of sixteen pipes tapping one another in a chain are small, not doubled at each tap", () => {
    let h = plumbed();
    h = must(h, pipe("p0", "supply-cold", { open: true }, { fixture: "wh", port: "cold" }, { path: [P(0, 200), P(500, 200)], storey: "s0" }));
    for (let i = 1; i < 16; i++) {
      // each pipe taps the one before it, and ends on a tee of another that taps it too: two roads to the same pipe, so a text that copies what it taps doubles at every step
      h = must(h, pipe(`p${i}`, "supply-cold", { run: `p${i - 1}` }, { open: true }, { path: [P(300, 200), P(300 + i, 400)] }));
      h = must(h, pipe(`q${i}`, "supply-cold", { run: `p${i - 1}` }, { run: `p${i}` }, { path: [P(300, 200), P(300 + i, 400)] }));
    }
    const inputs = furnishInputs(h.head);
    const size = [...inputs.values()].reduce((n, s) => n + s.length, 0);
    expect(size).toBeLessThan(200_000);
    expect(Math.max(...[...inputs.entries()].filter(([k]) => k.startsWith("run/")).map(([, v]) => v.length))).toBeLessThan(2_000);
    // and a change to the first pipe is still seen by every pipe that taps it, however far
    const moved = must(h, tx("mv", [{ op: "fixture.move", id: "wh" as never, at: P(700, 500) }]));
    const after = furnishInputs(moved.head);
    for (const id of ["p0", "p1", "p8", "p15", "q15"]) expect(after.get(`run/${id}`), id).not.toBe(inputs.get(`run/${id}`));
  });
});
