/**
 * The history file travels with its house (stage 6): copied, brought in, restored, shared. Each operation is text in, text out, and none trusts a history it was handed.
 */
import { describe, expect, it } from "vitest";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { canonical } from "../index";
import { digest } from "../hash";
import { copyOfHistory, headerOf, historyForImport, historyRestoredTo, rekeyHistory, withCopyRev } from "./files";
import { applyCommands, loadLive, openKept, openOld, redoLive, renameLive, revisionOf, saveLive, stacksOf, undoLive, type Live } from "./live";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;
const AT = "2026-01-01T00:00:00.000Z";

/** A sample house with two edits made on it: the lives after each. */
function edited(): { zero: Live; one: Live; two: Live } {
  const o = openOld(createSampleHouse(AT));
  if (!o.ok) throw new Error(o.reason);
  const level = o.live.model.levels[0]!.id;
  const wall = (id: string, y: number): Command => ({ type: "architecture.addWall", payload: { id, levelId: level, a: { x: -9000, y }, b: { x: 0, y } } });
  const one = applyCommands(o.live, [wall("f-one", -30000)], reduce, { label: "Add a wall", at: AT }).live;
  const two = applyCommands(one, [wall("f-two", -33000)], reduce, { label: "Add another wall", at: AT }).live;
  return { zero: o.live, one, two };
}

describe("a history file's header", () => {
  it("says where the file is (tip) and which house it is, and is read from the first line alone", () => {
    const { two } = edited();
    const text = saveLive(two, { copyRev: revisionOf(two) });
    expect(headerOf(text)).toMatchObject({ id: two.meta.id, createdAt: two.meta.createdAt, tip: revisionOf(two), copyRev: revisionOf(two) });
    expect(headerOf("not a history")).toBeNull();
    expect(headerOf(`${JSON.stringify({ hearth: "other", v: 1 })}\nrest`)).toBeNull();
    expect(headerOf("x".repeat(5000) + "\nrest")).toBeNull();
  });

  it("is re-keyed for another house by changing the id and nothing else: every digest of the chain holds, and the house reads back as itself", () => {
    const { two } = edited();
    const text = saveLive(two);
    const other = rekeyHistory(text, "another-house")!;
    expect(headerOf(other)!.id).toBe("another-house");
    expect(other.slice(other.indexOf("\n"))).toBe(text.slice(text.indexOf("\n")));
    const back = loadLive(other);
    expect(back.ok && back.live.meta.id).toBe("another-house");
    expect(back.ok && canonical(back.live.history.head)).toBe(canonical(two.history.head));
    expect(rekeyHistory("not a history", "x")).toBeNull();
  });
});

describe("a copy of a house", () => {
  it("keeps the whole history for a new house, named as the copy is: one more entry, which undo takes back", () => {
    const { two } = edited();
    const made = copyOfHistory(two.model, saveLive(two), "Sample copy")!;
    expect(made).not.toBeNull();
    const copy = made.forId("copy-id");
    const read = loadLive(copy);
    if (!read.ok) throw new Error(read.reason);
    expect(read.live.meta.id).toBe("copy-id");
    expect(read.live.model.name).toBe("Sample copy");
    expect(made.model.name).toBe("Sample copy");
    expect(read.live.history.entries).toHaveLength(two.history.entries.length + 1);
    // the original's entries are the copy's first entries, digest for digest
    expect(read.live.history.entries.slice(0, two.history.entries.length).map((e) => e.digest)).toEqual(two.history.entries.map((e) => e.digest));
    expect(stacksOf(read.live)).toMatchObject({ undo: 3, undoLabel: "Rename the house" });
    const u = undoLive(read.live, AT);
    expect(u.ok && u.live.model.name).toBe(two.model.name);
    // and the house the library would hold for the copy (the house the copy is, with the copy's id) opens on it, with the undo
    expect(openKept({ ...made.model, id: "copy-id" } as HouseModel, copy)).not.toBeNull();
    // the same name is no extra entry
    const same = loadLive(copyOfHistory(two.model, saveLive(two), two.model.name)!.forId("c2"));
    expect(same.ok && same.live.history.entries.length).toBe(two.history.entries.length);
  });

  it("is made from the history where it is ahead of its copy (a save was cut off): the copy's house is the history's, so the copy opens, with everything the history held (review of #139)", () => {
    const { one, two } = edited();
    // the file is at two edits, and its copy is the house one edit ago: what a save cut off between the two leaves
    const ahead = saveLive(two, { copyRev: revisionOf(one) });
    const made = copyOfHistory(one.model, ahead, "Sample copy")!;
    expect(made).not.toBeNull();
    expect(Object.keys(made.model.elements)).toEqual(expect.arrayContaining(Object.keys(two.model.elements)));
    expect(Object.keys(made.model.elements).length).toBe(Object.keys(two.model.elements).length);
    const copy = made.forId("copy-id");
    const house = { ...made.model, id: "copy-id" } as HouseModel;
    const opened = openKept(house, copy);
    expect(opened).not.toBeNull();
    expect(opened!.copyStale).toBe(false);
    expect(Object.keys(opened!.live.history.head.walls)).toContain("f-two");
    expect(stacksOf(opened!.live)).toMatchObject({ undoLabel: "Rename the house" });
  });

  it("is refused when the history does not derive the house it is copied from (the copy is then made the old way)", () => {
    const { one, two } = edited();
    expect(copyOfHistory(one.model, saveLive(two), "X")).toBeNull();
    expect(copyOfHistory(two.model, "junk", "X")).toBeNull();
  });
});

describe("bringing a house in with its history", () => {
  it("brings the history for the new house when it derives the house it came with, and keeps a history that is ahead of its copy", () => {
    const { one, two } = edited();
    const text = saveLive(two);
    const got = historyForImport(two.model, text, "brought-in")!;
    expect(headerOf(got)!.id).toBe("brought-in");
    const read = loadLive(got);
    expect(read.ok && read.live.history.entries.length).toBe(two.history.entries.length);
    // ahead of the copy it came with (the copy is the house one edit ago, and the file says so)
    const ahead = saveLive(two, { copyRev: revisionOf(one) });
    expect(historyForImport(one.model, ahead, "brought-in")).not.toBeNull();
  });

  it("replays every snapshot of a history that came from outside, so a forged older one is refused (review of #139)", () => {
    const { two } = edited();
    // a long history: it holds three snapshots (the file keeps one every 64 entries), and the app's own check replays only from the one before the head
    let long = two;
    for (let i = 0; long.history.entries.length < 130; i += 1) long = renameLive(long, `Name ${i}`, AT);
    const text = saveLive(long);
    const cut = text.indexOf("\n");
    const file = JSON.parse(text.slice(cut + 1)) as { snapshots: { seq: number; digest: string; doc: { name: string } }[] };
    expect(file.snapshots.length).toBeGreaterThanOrEqual(3);
    // a forger renames the oldest snapshot and puts the matching digest on it: undo past it would start from a house that was never there
    const forged = JSON.parse(JSON.stringify(file)) as typeof file;
    const target = forged.snapshots[0]!;
    target.doc = { ...target.doc, name: "Forged name" };
    target.digest = digest(target.doc);
    const bad = `${text.slice(0, cut)}\n${canonical(forged)}`;
    // the window check (the app's own files) does not replay it; the check an outside file gets does
    expect(loadLive(bad).ok).toBe(true);
    expect(loadLive(bad, { verify: "full" }).ok).toBe(false);
    expect(historyForImport(long.model, bad, "x")).toBeNull();
    // the real one still comes in
    expect(historyForImport(long.model, text, "x")).not.toBeNull();
  });

  it("is refused for a history that does not belong to the house it came with: another house's, an older copy than the file says, text that is not a history, nothing at all", () => {
    const { zero, two } = edited();
    expect(historyForImport(zero.model, saveLive(two), "x")).toBeNull();
    expect(historyForImport({ ...two.model, name: "Renamed by hand" }, saveLive(two), "x")).toBeNull();
    expect(historyForImport(two.model, "junk", "x")).toBeNull();
    expect(historyForImport(two.model, undefined, "x")).toBeNull();
    expect(historyForImport(two.model, "", "x")).toBeNull();
    expect(historyForImport({ ...two.model, id: "another" }, saveLive(two), "x")).toBeNull();
  });
});

describe("restoring a house to a revision of its history", () => {
  it("is one more entry, undo takes it back and redo puts it back: nothing the history held is lost", () => {
    const { one, two } = edited();
    const text = saveLive(two);
    const restored = historyRestoredTo(two.model, one.model, text, revisionOf(one))!;
    expect(restored).not.toBeNull();
    const read = loadLive(restored);
    if (!read.ok) throw new Error(read.reason);
    expect(read.live.history.entries).toHaveLength(two.history.entries.length + 1);
    expect(read.live.history.entries.slice(0, two.history.entries.length).map((e) => e.digest)).toEqual(two.history.entries.map((e) => e.digest));
    expect(canonical(read.live.history.head)).toBe(canonical(one.history.head));
    expect(Object.keys(read.live.history.head.walls)).not.toContain("f-two");
    expect(stacksOf(read.live)).toMatchObject({ undoLabel: "Go back to an earlier version" });
    const u = undoLive(read.live, AT);
    if (!u.ok) throw new Error(u.reason);
    expect(Object.keys(u.live.history.head.walls)).toContain("f-two");
    const r = redoLive(u.live, AT);
    expect(r.ok && canonical(r.live.history.head)).toBe(canonical(one.history.head));
    // the file reads back to the same house
    const again = loadLive(saveLive(read.live));
    expect(again.ok && canonical(again.live.history.head)).toBe(canonical(one.history.head));
  });

  it("is refused where the revision is not on the history, or the house put back is not the house at that revision", () => {
    const { zero, one, two } = edited();
    const text = saveLive(two);
    expect(historyRestoredTo(two.model, one.model, text, "a-revision-of-nothing")).toBeNull();
    expect(historyRestoredTo(two.model, zero.model, text, revisionOf(one))).toBeNull();
    expect(historyRestoredTo(two.model, one.model, "junk", revisionOf(one))).toBeNull();
    // a house file the history does not derive is not what is being put back over
    expect(historyRestoredTo(zero.model, one.model, text, revisionOf(one))).toBeNull();
    // going back to where the house already is changes nothing but is not refused
    expect(historyRestoredTo(two.model, two.model, text, revisionOf(two))).not.toBeNull();
  });

  it("records the revision the copy really stands at, not the history's tip: a restore cut off before its copy is written still opens, with what the history held (review of #139)", () => {
    const { zero, one, two } = edited();
    // an earlier save was cut off: the file is at two edits, its copy is the house at one
    const ahead = saveLive(two, { copyRev: revisionOf(one) });
    const restored = historyRestoredTo(one.model, zero.model, ahead, revisionOf(zero))!;
    expect(restored).not.toBeNull();
    expect(headerOf(restored)!.copyRev).toBe(revisionOf(one));
    // the restore stops before the house file is written: the copy is still the house at one edit
    const opened = openKept(one.model, restored)!;
    expect(opened).not.toBeNull();
    expect(opened.copyStale).toBe(true);
    expect(Object.keys(opened.live.history.head.walls)).not.toContain("f-one");
    // undo takes the restore back: both edits are still there
    const u = undoLive(opened.live, AT);
    expect(u.ok && Object.keys(u.live.history.head.walls)).toEqual(expect.arrayContaining(["f-one", "f-two"]));
    // once the copy is written the file says so
    const done = withCopyRev(restored, headerOf(restored)!.tip!)!;
    expect(headerOf(done)!.copyRev).toBe(headerOf(restored)!.tip);
    expect(openKept(zero.model, done)).not.toBeNull();
  });
});
