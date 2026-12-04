/**
 * An AI turn is a branch (stage 5, plan D2) over `Live`: it works on its own line while the person edits the main line, merges by replaying on the head as it is then, stops (nothing partly merged)
 * where the person changed what it touched, is thrown away when stopped, and is undone as an entry on top of the history.
 */
import { describe, expect, it } from "vitest";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { isDoor, isWall, isWindow } from "@hearth/engine/src/core/model/guards";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { canonical, checkEverything } from "../index";
import { applyCommands, loadLive, openOld, saveLive, stacksOf, undoLive, type Live } from "./live";
import { applyTurn, baseDocOf, changesOfTurn, mergeTurn, openTurn, rebaseTurn, redoMergedTurn, resumeTurn, turnCounter, undoMergedTurn } from "./turn";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;
const AT = "2026-01-01T00:00:00.000Z";

const open = (): Live => {
  const o = openOld(createSampleHouse(AT));
  if (!o.ok) throw new Error(o.reason);
  return o.live;
};
/**
 * A house that has been edited once. (The first edit of a freshly imported house also puts its beams in the order the translator keeps them: a transaction made against the house before that carries
 * the old order and is rejected on the house after it. That is a stop like any other, and `rebaseTurn` repairs it: see "a stale order" below. The tests of a plain merge start after it.)
 */
const settled = (): Live => person(open(), wall(open().model.levels[0]!.id, "settle-wall", -120000), "Settle");
const ids = (m: HouseModel) => Object.keys(m.elements);
/** A wall of the house with nothing hosted in it, long enough for a window. */
const freeWall = (live: Live, level: string) => {
  const hosted = new Set(Object.values(live.model.elements).filter((e) => isDoor(e) || isWindow(e)).map((e) => (e as unknown as { wallId: string }).wallId));
  return wallsOf(live, level).find((w) => !hosted.has(w.id) && Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) > 5000)!;
};
const wallsOf = (live: Live, level: string) => Object.values(live.model.elements).filter((e) => isWall(e) && e.levelId === level) as { id: string; a: { x: number; y: number }; b: { x: number; y: number } }[];
const person = (live: Live, cmd: Command, label = "Person edit"): Live => {
  const r = applyCommands(live, [cmd], reduce, { label, at: AT, origin: "editor" });
  expect(r.live, label).not.toBe(live);
  return r.live;
};
const wall = (level: string, id: string, y: number): Command => ({ type: "architecture.addWall", payload: { id, levelId: level, a: { x: -9000, y }, b: { x: 0, y } } });
const windowOn = (level: string, id: string, wallId: string, offsetMm: number): Command => ({ type: "architecture.addWindow", payload: { id, levelId: level, wallId, offsetMm, widthMm: 1000 } });

describe("a turn is a branch of the house", () => {
  it("works on its own line: the main line is untouched while the turn applies commands, and the turn's model shows them", () => {
    const main = open();
    const level = main.model.levels[0]!.id;
    const t0 = openTurn(main, "turn-1");
    const { turn, applied } = applyTurn(t0, [wall(level, "ai-wall", -30000)], reduce, { label: "Add a wall", at: AT });
    expect(applied.record?.outcome).toBe("translated");
    expect(ids(turn.branch.model)).toContain("ai-wall");
    expect(ids(main.model)).not.toContain("ai-wall");
    expect(canonical(main.history.head)).toBe(canonical(t0.branch.history.genesis));
    expect(turn.branch.history.entries).toHaveLength(1);
    expect(changesOfTurn(turn).touched.size).toBeGreaterThan(0);
    expect(changesOfTurn(t0).touched.size).toBe(0);
  });

  it("counts from a place of its own: nothing the turn makes is named like what the main line makes", () => {
    const main = open();
    expect(turnCounter("turn-1")).toBeGreaterThan(10_000_000);
    expect(turnCounter("turn-1")).toBe(turnCounter("turn-1"));
    expect(turnCounter("turn-1")).not.toBe(turnCounter("turn-2"));
    const level = main.model.levels[0]!.id;
    const { turn } = applyTurn(openTurn(main, "turn-1"), [wall(level, "ai-wall", -30000)], reduce, { at: AT });
    const mine = person(main, wall(level, "my-wall", -33000));
    const txIds = (l: Live) => l.history.entries.map((e) => (e.kind === "tx" ? e.tx.id : e.id));
    expect(txIds(turn.branch).filter((id) => txIds(mine).includes(id))).toEqual([]);
  });

  it("merges onto an untouched main line: the turn's work is on it, as entries of the history, and every check passes", () => {
    const main = open();
    const level = main.model.levels[0]!.id;
    let turn = openTurn(main, "turn-1");
    turn = applyTurn(turn, [wall(level, "ai-wall", -30000)], reduce, { label: "Add a wall", at: AT }).turn;
    turn = applyTurn(turn, [wall(level, "ai-wall-2", -33000)], reduce, { label: "Add another wall", at: AT }).turn;
    const merged = mergeTurn(main, turn);
    if (!merged.ok) throw new Error(JSON.stringify(merged.stop));
    expect(ids(merged.live.model)).toEqual(expect.arrayContaining(["ai-wall", "ai-wall-2"]));
    expect(merged.seqs).toEqual([1, 2]);
    expect(merged.live.history.entries).toHaveLength(2);
    expect(checkEverything(merged.live.history.head)).toEqual([]);
    expect(canonical(merged.live.history.head)).toBe(canonical(turn.branch.history.head));
    // the merged house is a house like any other: it saves and loads
    const back = loadLive(saveLive(merged.live));
    expect(back.ok && canonical(back.live.history.head)).toBe(canonical(merged.live.history.head));
  });

  it("a turn that changed nothing merges to the same main line", () => {
    const main = open();
    const merged = mergeTurn(main, openTurn(main, "turn-1"));
    expect(merged.ok && merged.live).toBe(main);
    expect(merged.ok && merged.seqs).toEqual([]);
  });
});

describe("the person edits while the turn works", () => {
  it("no conflict: the person's edit and the turn's work are both on the merged line, and both started from where the turn did", () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    let turn = openTurn(main, "turn-1");
    turn = applyTurn(turn, [wall(level, "ai-wall", -30000)], reduce, { label: "Add a wall", at: AT }).turn;
    // the person draws a wall far from it, on the main line, while the turn works
    const mine = person(person(main, wall(level, "my-wall", -60000), "Add a wall"), wall(level, "my-wall-2", -63000), "Add another wall");
    const merged = mergeTurn(mine, turn);
    if (!merged.ok) throw new Error(JSON.stringify(merged.stop) + merged.ids);
    expect(ids(merged.live.model)).toEqual(expect.arrayContaining(["ai-wall", "my-wall", "my-wall-2"]));
    expect(merged.seqs).toEqual([4]);
    expect(checkEverything(merged.live.history.head)).toEqual([]);
    // the person's own edits are still theirs, in order, under the turn's
    expect(merged.live.history.entries.map((e) => e.kind === "tx" && e.tx.note)).toEqual(["Settle", "Add a wall", "Add another wall", "Add a wall"]);
    expect(baseDocOf(mine, turn)).not.toBeNull();
  });

  it("a real conflict: the person moved the wall the turn put a window in; the merge stops, names it, and nothing is partly merged", () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    const target = freeWall(main, level);
    let turn = openTurn(main, "turn-1");
    turn = applyTurn(turn, [windowOn(level, "ai-window", target.id, 2500)], reduce, { label: "Add a window", at: AT }).turn;
    expect(ids(turn.branch.model)).toContain("ai-window");
    // meanwhile the person moves that wall
    const mine = person(main, { type: "element.move", payload: { id: target.id, dx: 0, dy: 300 } } as Command, "Move a wall");
    const merged = mergeTurn(mine, turn);
    expect(merged.ok).toBe(false);
    if (merged.ok) return;
    expect(["merge.touched", "merge.rejected"]).toContain(merged.stop.code);
    expect(merged.ids).toContain(target.id);
    // the main line is exactly what it was: the window is not on it, the person's move is
    expect(ids(mine.model)).not.toContain("ai-window");
    expect(mine.history.entries).toHaveLength(main.history.entries.length + 1);
  });

  it("the repair: the turn is begun again from the person's house with its own commands applied to it, and merges; the steps that do not apply are named", () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    const target = freeWall(main, level);
    let turn = openTurn(main, "turn-1");
    turn = applyTurn(turn, [windowOn(level, "ai-window", target.id, 2500)], reduce, { label: "Add a window", at: AT }).turn;
    turn = applyTurn(turn, [wall(level, "ai-wall", -30000)], reduce, { label: "Add a wall", at: AT }).turn;
    const mine = person(main, { type: "element.move", payload: { id: target.id, dx: 0, dy: 300 } } as Command, "Move a wall");
    expect(mergeTurn(mine, turn).ok).toBe(false);
    const { turn: again, notApplied } = rebaseTurn(mine, turn, reduce);
    expect(notApplied).toEqual([]);
    expect(again.baseSeq).toBe(mine.history.entries.length);
    // the branch is the person's house with the turn's work on it
    expect(ids(again.branch.model)).toEqual(expect.arrayContaining(["ai-window", "ai-wall"]));
    const merged = mergeTurn(mine, again);
    if (!merged.ok) throw new Error(JSON.stringify(merged.stop));
    expect(ids(merged.live.model)).toEqual(expect.arrayContaining(["ai-window", "ai-wall"]));
    expect(checkEverything(merged.live.history.head)).toEqual([]);
    // the wall stayed where the person put it
    expect(wallsOf(merged.live, level).find((w) => w.id === target.id)!.a.y).toBe(target.a.y + 300);
  });

  it("a step that cannot apply to the person's house is listed, not forced: the person deleted the wall the turn put a window in", () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    const target = freeWall(main, level);
    let turn = openTurn(main, "turn-1");
    turn = applyTurn(turn, [windowOn(level, "ai-window", target.id, 2500)], reduce, { label: "Add a window", at: AT }).turn;
    turn = applyTurn(turn, [wall(level, "ai-wall", -30000)], reduce, { label: "Add a wall", at: AT }).turn;
    const mine = person(main, { type: "element.remove", payload: { id: target.id } } as Command, "Delete a wall");
    const { turn: again, notApplied } = rebaseTurn(mine, turn, reduce);
    expect(notApplied).toEqual(["Add a window"]);
    expect(ids(again.branch.model)).toContain("ai-wall");
    expect(ids(again.branch.model)).not.toContain("ai-window");
    expect(mergeTurn(mine, again).ok).toBe(true);
  });

  it("a stale order: a turn begun before the house's first edit is rejected on the house after it, and the repair merges it", () => {
    const main = open();
    const level = main.model.levels[0]!.id;
    const turn = applyTurn(openTurn(main, "turn-1"), [wall(level, "ai-wall", -30000)], reduce, { label: "Add a wall", at: AT }).turn;
    const mine = person(main, wall(level, "my-wall", -60000), "Add a wall");
    const first = mergeTurn(mine, turn);
    expect(first.ok).toBe(false);
    expect(!first.ok && first.stop.code).toBe("merge.rejected");
    const { turn: again, notApplied } = rebaseTurn(mine, turn, reduce);
    expect(notApplied).toEqual([]);
    const merged = mergeTurn(mine, again);
    expect(merged.ok && ids(merged.live.model)).toEqual(expect.arrayContaining(["ai-wall", "my-wall"]));
  });

  it("an edit of the person's far from what the turn touched is not a stop", () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    const target = freeWall(main, level);
    const turn = applyTurn(openTurn(main, "turn-1"), [windowOn(level, "ai-window", target.id, 2500)], reduce, { at: AT }).turn;
    const elsewhere = person(main, wall(level, "far-away", -90000), "Add a wall");
    expect(mergeTurn(elsewhere, turn).ok).toBe(true);
  });

  it("a turn whose base is no longer on the main line (the house was opened again) is not merged", () => {
    const main = open();
    const level = main.model.levels[0]!.id;
    const edited = person(main, wall(level, "my-wall", -33000));
    const turn = applyTurn(openTurn(edited, "turn-1"), [wall(level, "ai-wall", -30000)], reduce, { at: AT }).turn;
    // another history, with fewer entries than the turn began from
    const merged = mergeTurn(main, turn);
    expect(merged.ok).toBe(false);
    expect(!merged.ok && merged.stop.code).toBe("merge.base-lost");
  });
});

describe("a turn that is stopped or fails", () => {
  it("is thrown away: it was never on the main line, so there is nothing to take back", () => {
    const main = open();
    const level = main.model.levels[0]!.id;
    let turn = openTurn(main, "turn-1");
    turn = applyTurn(turn, [wall(level, "ai-wall", -30000)], reduce, { at: AT }).turn;
    expect(ids(turn.branch.model)).toContain("ai-wall");
    // (nothing is done with `turn`: it is dropped)
    expect(ids(main.model)).not.toContain("ai-wall");
    expect(main.history.entries).toHaveLength(0);
  });
});

describe("undoing a merged turn", () => {
  const mergedTurn = () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    let turn = openTurn(main, "turn-1");
    turn = applyTurn(turn, [wall(level, "ai-wall", -30000)], reduce, { label: "Add a wall", at: AT }).turn;
    turn = applyTurn(turn, [wall(level, "ai-wall-2", -33000)], reduce, { label: "Add another wall", at: AT }).turn;
    const m = mergeTurn(main, turn);
    if (!m.ok) throw new Error("merge " + JSON.stringify(m.stop));
    return { main, level, merged: m };
  };

  it("applies the inverse on top of the history, keeps what the person did after the turn, and leaves the undo stack as if the turn were never made", () => {
    const { level, merged } = mergedTurn();
    const later = person(merged.live, wall(level, "my-later-wall", -90000), "Add a wall");
    const undone = undoMergedTurn(later, merged.seqs, AT);
    if (!undone.ok) throw new Error(undone.reason);
    expect(ids(undone.live.model)).not.toContain("ai-wall");
    expect(ids(undone.live.model)).not.toContain("ai-wall-2");
    expect(ids(undone.live.model)).toContain("my-later-wall");
    // on top of the history: it grew, and nothing before it was rewritten
    expect(undone.live.history.entries).toHaveLength(later.history.entries.length + merged.seqs.length);
    expect(undone.live.history.entries.slice(0, later.history.entries.length).map((e) => e.digest)).toEqual(later.history.entries.map((e) => e.digest));
    expect(checkEverything(undone.live.history.head)).toEqual([]);
    // the stack stands as if the turn were never made: the person's own edit is next to undo, and redo is the turn
    expect(stacksOf(undone.live)).toMatchObject({ undo: 2, undoLabel: "Add a wall" });
    const mine = undoLive(undone.live, AT);
    expect(mine.ok && ids(mine.live.model)).not.toContain("my-later-wall");
    // putting the turn back is one call, and it is refused only where the person has edited what it changed
    const back = redoMergedTurn(undone.live, undone.undone!, AT);
    if (!back.ok) throw new Error(back.reason);
    expect(ids(back.live.model)).toEqual(expect.arrayContaining(["ai-wall", "ai-wall-2", "my-later-wall"]));
  });

  it("is refused, whole, in words, where the person has since edited what the turn changed: nothing is written", () => {
    const { merged } = mergedTurn();
    const later = person(merged.live, { type: "element.move", payload: { id: "ai-wall", dx: 0, dy: 600 } } as Command, "Move a wall");
    const undone = undoMergedTurn(later, merged.seqs, AT);
    expect(undone.ok).toBe(false);
    expect(!undone.ok && undone.reason).toMatch(/cannot be taken back/);
  });

  it("a turn with nothing merged has nothing to take back", () => {
    const main = open();
    const r = undoMergedTurn(main, [], AT);
    expect(r.ok && r.live).toBe(main);
  });

  it("the windows of a turn that put some in are taken back with it", () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    const target = freeWall(main, level);
    const before = Object.values(main.model.elements).filter((e) => isWindow(e) || isDoor(e)).length;
    const turn = applyTurn(openTurn(main, "turn-1"), [windowOn(level, "ai-window", target.id, 2500)], reduce, { label: "Add a window", at: AT }).turn;
    const m = mergeTurn(main, turn);
    if (!m.ok) throw new Error("merge");
    expect(Object.values(m.live.model.elements).filter((e) => isWindow(e) || isDoor(e)).length).toBe(before + 1);
    const u = undoMergedTurn(m.live, m.seqs, AT);
    if (!u.ok) throw new Error(u.reason);
    expect(Object.values(u.live.model.elements).filter((e) => isWindow(e) || isDoor(e)).length).toBe(before);
  });
});

describe("review of the stack (Sol, #143)", () => {
  it("bringing a turn back puts back the turn's own undo, not whichever undo came last: a personal door undone meanwhile stays undone", () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    const turn = applyTurn(openTurn(main, "turn-1"), [wall(level, "ai-wall", -30000)], reduce, { label: "Add a wall", at: AT }).turn;
    const m = mergeTurn(main, turn);
    if (!m.ok) throw new Error("merge");
    const mine = person(m.live, wall(level, "my-wall", -90000), "My wall");
    const gone = undoMergedTurn(mine, m.seqs, AT);
    if (!gone.ok) throw new Error(gone.reason);
    // the person undoes their own wall (the next edit that stands)
    const undid = undoLive(gone.live, AT);
    if (!undid.ok) throw new Error(undid.reason);
    expect(ids(undid.live.model)).not.toContain("my-wall");
    expect(ids(undid.live.model)).not.toContain("ai-wall");
    const back = redoMergedTurn(undid.live, gone.undone!, AT);
    if (!back.ok) throw new Error(back.reason);
    expect({ ai: ids(back.live.model).includes("ai-wall"), mine: ids(back.live.model).includes("my-wall") }).toEqual({ ai: true, mine: false });
  });

  it("a wall added without an id is the same wall when the turn is begun again, and the window put on it is still there", () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    let turn = openTurn(main, "turn-1");
    const unnamed: Command = { type: "architecture.addWall", payload: { levelId: level, a: { x: -9000, y: -30000 }, b: { x: 0, y: -30000 } } };
    const first = applyTurn(turn, [unnamed], reduce, { label: "Add a wall", at: AT });
    turn = first.turn;
    const wallId = Object.keys(turn.branch.model.elements).find((id) => !ids(main.model).includes(id))!;
    expect(wallId).toBeTruthy();
    turn = applyTurn(turn, [windowOn(level, "ai-window", wallId, 3000)], reduce, { label: "Add a window", at: AT }).turn;
    expect(ids(turn.branch.model)).toContain("ai-window");
    const again = rebaseTurn(main, turn, reduce);
    expect(again.notApplied).toEqual([]);
    expect(ids(again.turn.branch.model)).toEqual(expect.arrayContaining([wallId, "ai-window"]));
    expect(canonical(again.turn.branch.history.head)).toBe(canonical(turn.branch.history.head));
  });

  it("a rename in a turn is replayed on the main line: an otherwise valid merge is not stopped by it", () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    let turn = openTurn(main, "turn-1");
    turn = applyTurn(turn, [wall(level, "ai-wall", -30000)], reduce, { label: "Add a wall", at: AT }).turn;
    turn = applyTurn(turn, [{ type: "house.setName", payload: { name: "My cottage" } } as Command], reduce, { label: "Rename the house", at: AT }).turn;
    const m = mergeTurn(main, turn);
    if (!m.ok) throw new Error(JSON.stringify(m.stop));
    expect(m.live.model.name).toBe("My cottage");
    expect(ids(m.live.model)).toContain("ai-wall");
    // undone with the turn, and brought back
    const gone = undoMergedTurn(m.live, m.seqs, AT);
    if (!gone.ok) throw new Error(gone.reason);
    expect(gone.live.model.name).toBe(main.model.name);
    const back = redoMergedTurn(gone.live, gone.undone!, AT);
    expect(back.ok && back.live.model.name).toBe("My cottage");
  });

  it("a rename on both sides is a conflict of its own: the merge stops and names the house's name", () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    let turn = openTurn(main, "turn-1");
    turn = applyTurn(turn, [{ type: "house.setName", payload: { name: "AI name" } } as Command], reduce, { label: "Rename the house", at: AT }).turn;
    turn = applyTurn(turn, [wall(level, "ai-wall", -30000)], reduce, { label: "Add a wall", at: AT }).turn;
    const mine = person(main, { type: "house.setName", payload: { name: "Person name" } } as Command, "Rename the house");
    const m = mergeTurn(mine, turn);
    expect(m.ok).toBe(false);
    expect(!m.ok && m.stop.code).toBe("merge.touched");
    expect(mine.model.name).toBe("Person name");
    // a rename on one side only is no conflict
    const elsewhere = person(main, wall(level, "far-away", -90000), "Add a wall");
    expect(mergeTurn(elsewhere, turn).ok).toBe(true);
  });

  it("a turn resumed after a reload starts from the place it began, so a conflict the person made is still a conflict at the merge (it is not silently rebased away)", () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    const target = freeWall(main, level);
    const turn = applyTurn(openTurn(main, "turn-1"), [windowOn(level, "ai-window", target.id, 2500)], reduce, { label: "Add a window", at: AT }).turn;
    const mine = person(main, { type: "element.move", payload: { id: target.id, dx: 0, dy: 300 } } as Command, "Move a wall");
    // the page is reloaded: only the steps, the base and what the steps made are kept
    const kept = JSON.parse(JSON.stringify({ log: turn.log, base: { seq: turn.baseSeq, revision: turn.baseRevision } }));
    const back = resumeTurn(mine, "turn-1", kept.log, kept.base, reduce);
    expect(back.baseLost).toBe(false);
    expect(back.notApplied).toEqual([]);
    expect(back.turn.baseSeq).toBe(main.history.entries.length);
    expect(canonical(back.turn.branch.history.head)).toBe(canonical(turn.branch.history.head));
    const merged = mergeTurn(mine, back.turn);
    expect(merged.ok).toBe(false);
    expect(!merged.ok && merged.ids).toContain(target.id);
  });

  it("a turn resumed where its base is gone is begun again from the head, and the steps that do not apply are listed", () => {
    const main = settled();
    const level = main.model.levels[0]!.id;
    const turn = applyTurn(openTurn(main, "turn-1"), [wall(level, "ai-wall", -30000)], reduce, { label: "Add a wall", at: AT }).turn;
    const other = person(open(), wall(open().model.levels[0]!.id, "other", -50000), "Other");
    const back = resumeTurn(other, "turn-1", turn.log, { seq: turn.baseSeq, revision: turn.baseRevision }, reduce);
    expect(back.baseLost).toBe(true);
    expect(ids(back.turn.branch.model)).toContain("ai-wall");
  });
});

