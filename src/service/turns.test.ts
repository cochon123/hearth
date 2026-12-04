import { runTestAction, completeTestTurn, waitForReady } from "./turn-test-fixtures";
// The turns the service runs: a branch of the house, the AI's tools on it, and an end in the main line (or in nothing).
import { describe, expect, it } from "vitest";
import type { Entry } from "@hearth/model";
import { applyCommands, loadLive, openOld, renameLive, undoLive } from "@hearth/model/live";
import { createReduce } from "@/core/commands/reducer";
import { mergeCommandHandlers } from "@/core/registry";
import { ENGINE_SYSTEMS } from "@/systems/analysis-registry";
import { loadHouse } from "@hearth/compiler/testing";
import { createEmptyHouse } from "@/core/samples/empty";
import { HouseService } from "./house-service";
import { HOUSE_MOVING } from "./house-handoff";
import { houseText, readHouseText, tipOf } from "./house-text";
import { MemoryStorage } from "./storage";
import { TurnRunner } from "./turns";
import { z } from "zod";
import { createToolCatalog } from "@/agent/tools/tool-catalog";
import { asCommand } from "@/agent/tools/mutate";
import type { HouseEvent } from "./protocol";

const reduce = createReduce(mergeCommandHandlers(ENGINE_SYSTEMS)) as never;
const copyOf = (id: string, name: string) => ({ id, name, elements: {}, levels: [] }) as never;
const HEADER = { id: "house_a", createdAt: "2026-11-18T09:00:00.000Z" };

async function started({ browser = false, language = false, empty = false, saveDelayMs = 0 } = {}) {
  const storage = new MemoryStorage();
  const svc = new HouseService({ storage, host: browser ? "browser" : "daemon", browserMoves: browser, turns: (host) => new TurnRunner(host, { language }), saveDelayMs, onError: () => undefined, now: () => "2026-11-18T11:00:00.000Z" });
  const blank = empty ? openOld(createEmptyHouse(HEADER.createdAt)) : null;
  if (blank && !blank.ok) throw new Error(blank.reason);
  const history = blank ? blank.live.history : loadHouse("slice");
  const window = svc.connect(() => undefined);
  await window.request("create", { id: "house_a", name: history.head.name, text: houseText(HEADER, history), copy: copyOf("house_a", "x"), origin: "scratch" });
  const loaded = loadLive(houseText(HEADER, history));
  if (!loaded.ok) throw new Error(loaded.reason);
  return { storage, svc, history, level: loaded.live.model.levels[0]!.id };
}

/** One more storey: an edit that needs no walls around it, and shows in the house by its name. */
let storeys = 0;
const storey = (_level: string, name: string) => ({ name, elevationMm: 5400 + 3000 * ++storeys, heightMm: 2700, order: 10 + storeys });

const quiet = new AbortController().signal;
const entriesOf = (events: HouseEvent[]) => events.flatMap((e) => (e.type === "entries" ? e.entries : []));
const namesOf = (text: string) => {
  const read = readHouseText(text);
  if (!read.ok) throw new Error(read.reason);
  return Object.values(read.history.head.storeys).map((l) => (l as { name?: string }).name);
};

describe("a turn the service runs", () => {
  it("removes a decoration on the house branch, keeps it out through a room edit and reload, and undoes the removal", async () => {
    const { svc, history } = await started();
    const id = "house_a";
    const w = svc.connect(() => undefined);
    const turn = "tu_remove_plant";
    expect(await w.request("turnOpen", { turn, id })).toMatchObject({ ok: true });
    const roomId = Object.values(history.head.spaces).find(room => room.use === "living")!.id;
    const list = async (pass: string) => {
      const result = await runTestAction(svc, { turn: pass, tool: "house_list_dressing", args: { roomId } });
      expect(result.ok, result.text).toBe(true);
      return result.data as { id: string; label: string; kind: string; hidden: boolean }[];
    };
    const before = await list(turn);
    const plant = before.find(item => item.label === "Floor plant")!;
    expect(plant?.hidden).toBe(false);
    const removal = await runTestAction(svc, { turn, tool: "house_change_dressing", args: { action: "remove", target: { decorationId: plant.id } } });
    expect(removal.ok, removal.text).toBe(true);
    expect(await list(turn)).toEqual(before.map(item => item.id === plant.id ? { ...item, hidden: true } : item));
    for (const target of [{ roomId, kind: "plant" }, { roomId, all: true }]) {
      const removed = await runTestAction(svc, { turn, tool: "house_change_dressing", args: { action: "remove", target } });
      expect(removed.ok, removed.text).toBe(true);
      expect((await list(turn)).every(item => item.hidden === ("all" in target || item.kind === target.kind))).toBe(true);
      const restored = await runTestAction(svc, { turn, tool: "house_change_dressing", args: { action: "restore", target } });
      expect(restored.ok, restored.text).toBe(true);
      expect(await list(turn)).toEqual(before.map(item => item.id === plant.id ? { ...item, hidden: true } : item));
    }
    await completeTestTurn(svc, turn);
    expect(await w.request("turnMerge", { turn })).toMatchObject({ ok: true });

    const loaded = loadLive((await w.request("open", { id }))!.text);
    if (!loaded.ok) throw new Error(loaded.reason);
    const edit = applyCommands(loaded.live, [{ type: "element.update", payload: { id: roomId, patch: { name: "Long Room", roomType: "hall" } } }], reduce);
    expect(edit.record?.outcome).toBe("translated");
    expect(edit.live.history.head.spaces[roomId]).toMatchObject({ name: "Long Room", use: "hall" });
    expect(edit.live.history.head.spaces[roomId]?.dressing).toEqual(loaded.live.history.head.spaces[roomId]?.dressing);
    expect(await w.request("append", { id, base: tipOf(loaded.live.history), entries: edit.live.history.entries.slice(loaded.live.history.entries.length) })).toMatchObject({ ok: true });

    const check = "tu_check_dressing";
    expect(await w.request("turnOpen", { turn: check, id })).toMatchObject({ ok: true });
    expect((await list(check)).find(item => item.id === plant.id)?.hidden).toBe(true);
    expect(await w.request("turnDiscard", { turn: check })).toBe(true);

    // History is ordered. Take back the subsequent room edit, then the design pass.
    const current = loadLive((await w.request("open", { id }))!.text);
    if (!current.ok) throw new Error(current.reason);
    const undone = undoLive(current.live);
    if (!undone.ok) throw new Error(undone.reason);
    expect(await w.request("append", { id, base: tipOf(current.live.history), entries: undone.live.history.entries.slice(current.live.history.entries.length) })).toMatchObject({ ok: true });
    expect(await w.request("turnRevert", { turn, id, back: true })).toMatchObject({ ok: true });
    const restored = loadLive((await w.request("open", { id }))!.text);
    if (!restored.ok) throw new Error(restored.reason);
    expect(restored.live.history.head.spaces[roomId]?.dressing).toBeUndefined();
  });

  it("keeps a completed build through a later conflict: the finished pass lands with the person's values kept, and nothing is set aside", async () => {
    const { svc, storage, level } = await started({ empty: true });
    const id = "house_a";
    const w = svc.connect(() => undefined);
    const build = "tu_build";
    expect(await w.request("turnOpen", { turn: build, id })).toMatchObject({ ok: true });
    for (const [tool, args] of [
      ["house_add_level", { id: "basement", name: "Basement", elevationMm: -2700, heightMm: 2700, order: -1 }],
      ["house_update_level", { id: level, patch: { heightMm: 2900 } }],
      ["architecture_add_wall", { id: "built-wall", levelId: level, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 } }],
    ] as const) {
      const result = await runTestAction(svc, { turn: build, tool, args });
      expect(result.ok, result.text).toBe(true);
    }
    await completeTestTurn(svc, build);
    expect(await w.request("turnMerge", { turn: build })).toMatchObject({ ok: true });
    const saved = loadLive(storage.texts.get(id)!);
    if (!saved.ok) throw new Error(saved.reason);
    expect(saved.live.history.entries).toContainEqual(expect.objectContaining({ kind: "break", why: "uncovered" }));
    expect(saved.live.model.elements["built-wall"]).toBeDefined();

    // a second pass raises a storey and renames the house; the person renames the house meanwhile, and the check ends on that: a meeting, with nothing left to try
    const finished = "tu_finish";
    expect(await w.request("turnOpen", { turn: finished, id })).toMatchObject({ ok: true });
    await runTestAction(svc, { turn: finished, tool: "house_set_name", args: { name: "The AI's name" } });
    await runTestAction(svc, { turn: finished, tool: "house_add_level", args: storey(level, "Attic") });
    const person = renameLive(saved.live, "Owner's name", HEADER.createdAt);
    expect(await w.request("append", { id, base: tipOf(saved.live.history), entries: [person.history.entries.at(-1)!] })).toMatchObject({ ok: true });
    await completeTestTurn(svc, finished);
    expect(await w.request("turnMerge", { turn: finished })).toMatchObject({ ok: true });

    const after = loadLive((await w.request("open", { id }))!.text);
    if (!after.ok) throw new Error(after.reason);
    expect(after.live.model.name).toBe("Owner's name");
    expect(after.live.model.levels.map((l) => l.name)).toContain("Attic");
    expect(after.live.model.elements["built-wall"]).toBeDefined();

    const next = "tu_next";
    expect(await w.request("turnOpen", { turn: next, id })).toMatchObject({ ok: true });
    expect(svc.houseTools.started!(next, id)).toBeNull();
    expect((await runTestAction(svc, { turn: next, tool: "house_get_element", args: { id: "built-wall" } })).ok).toBe(true);
  });

  it("says finished, not unfinished, when a finished pass that can't be added is set aside by the next request", async () => {
    const { svc, storage, level } = await started({ empty: true });
    const id = "house_a";
    const w = svc.connect(() => undefined);
    const pass = "tu_wall";
    expect(await w.request("turnOpen", { turn: pass, id })).toMatchObject({ ok: true });
    const wall = await runTestAction(svc, { turn: pass, tool: "architecture_add_wall", args: { id: "pass-wall", levelId: level, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 } } });
    expect(wall.ok, wall.text).toBe(true);
    // the person takes the storey away (after making another) while the pass works
    const saved = loadLive(storage.texts.get(id)!);
    if (!saved.ok) throw new Error(saved.reason);
    const other = { id: "other-floor", name: "Other", elevationMm: 0, heightMm: 2700, order: 1 };
    const mine = applyCommands(applyCommands(saved.live, [{ type: "level.add", payload: { level: other } }], reduce).live, [{ type: "level.remove", payload: { id: level } }], reduce).live;
    expect(Object.keys(mine.model.elements)).toEqual([]);
    expect(await w.request("append", { id, base: tipOf(saved.live.history), entries: mine.history.entries.slice(saved.live.history.entries.length) })).toMatchObject({ ok: true });
    await completeTestTurn(svc, pass);
    expect(await w.request("turnMerge", { turn: pass })).toMatchObject({ ok: false, reason: "stopped" });

    expect(await w.request("turnOpen", { turn: "tu_after", id })).toMatchObject({ ok: true });
    const said = svc.houseTools.started!("tu_after", id);
    expect(said).toContain("finished");
    expect(said).not.toContain("unfinished");
    expect(svc.turns!.has(pass)).toBe(false);
  });

  it("keeps the person's change to a record and the pass's other changes to it, field by field", async () => {
    const { svc, level } = await started({ empty: true });
    const id = "house_a";
    const w = svc.connect(() => undefined);
    const turn = "tu_settings";
    expect(await w.request("turnOpen", { turn, id })).toMatchObject({ ok: true });
    const before = loadLive((await w.request("open", { id }))!.text);
    if (!before.ok) throw new Error(before.reason);
    const raised = await runTestAction(svc, { turn, tool: "house_update_level", args: { id: level, patch: { name: "Main floor", heightMm: 3000 } } });
    expect(raised.ok, raised.text).toBe(true);
    // the person renames the same storey meanwhile
    const mine = applyCommands(before.live, [{ type: "level.update", payload: { id: level, patch: { name: "Ground (mine)" } } }], reduce);
    expect(await w.request("append", { id, base: tipOf(before.live.history), entries: mine.live.history.entries.slice(before.live.history.entries.length) })).toMatchObject({ ok: true });
    await completeTestTurn(svc, turn);
    expect(await w.request("turnMerge", { turn })).toMatchObject({ ok: true });
    const saved = loadLive((await w.request("open", { id }))!.text);
    if (!saved.ok) throw new Error(saved.reason);
    const storey = saved.live.model.levels.find((l) => l.id === level)!;
    expect(storey.name).toBe("Ground (mine)");
    expect(storey.heightMm).toBe(3000);
  });

  it("keeps a rebuild ready when saving fails and retries the same changes once", async () => {
    const { svc, storage, level } = await started({ empty: true, saveDelayMs: 60_000 });
    const id = "house_a", turn = "tu_rebuild";
    const w = svc.connect(() => undefined);
    expect(await w.request("turnOpen", { turn, id })).toMatchObject({ ok: true });
    const result = await runTestAction(svc, { turn, tool: "house_update_level", args: { id: level, patch: { heightMm: 2900 } } });
    expect(result.ok, result.text).toBe(true);
    const added = await runTestAction(svc, { turn, tool: "architecture_add_wall", args: { id: "rebuilt-wall", levelId: level, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 } } });
    expect(added.ok, added.text).toBe(true);
    await completeTestTurn(svc, turn);
    storage.failWrites = new Error("Disk unavailable");
    await expect(w.request("turnMerge", { turn })).rejects.toThrow();
    const kept = loadLive(storage.texts.get(id)!);
    expect(kept.ok && kept.live.model.elements["rebuilt-wall"]).toBeUndefined();
    expect(svc.turns!.list(id)).toEqual([expect.objectContaining({ turn, ready: true })]);

    storage.failWrites = null;
    expect(await w.request("turnMerge", { turn })).toMatchObject({ ok: false, reason: "checking" });
    await waitForReady(svc, turn);
    expect(await w.request("turnMerge", { turn })).toMatchObject({ ok: true });
    const restarted = new HouseService({ storage, host: "daemon" }).connect(() => undefined);
    const saved = loadLive((await restarted.request("open", { id }))!.text);
    expect(saved.ok && saved.live.model.elements["rebuilt-wall"]).toBeDefined();
    expect(saved.ok && saved.live.model.levels[0]?.heightMm).toBe(2900);
    expect(saved.ok && saved.live.history.entries).toHaveLength(2);
  });

  it("runs the AI's tools on a branch, leaves the house alone until the merge, and then tells every window what it added", async () => {
    const { storage, svc, history, level } = await started();
    const mine: HouseEvent[] = [], other: HouseEvent[] = [];
    const w1 = svc.connect((e) => mine.push(e)), w2 = svc.connect((e) => other.push(e));
    await w1.request("watch", { id: "house_a" });
    await w2.request("watch", { id: "house_a" });
    expect(await w1.request("turnOpen", { turn: "tu_1", id: "house_a", label: "Add a bedroom" })).toEqual({ ok: true, baseSeq: history.entries.length, baseRevision: expect.any(String) });

    const added = await runTestAction(svc, { turn: "tu_1", tool: "house_add_level", args: storey(level, "Guest bedroom") });
    expect(added.ok, added.text).toBe(true);
    // what the turn has done is its branch's: the house as kept is as it was, and what the AI reads is the branch
    expect(svc.turns!.has("tu_1")).toBe(true);
    expect(namesOf((await w1.request("open", { id: "house_a" }))!.text)).not.toContain("Guest bedroom");
    const listed = await runTestAction(svc, { turn: "tu_1", tool: "house_inspect", args: {} });
    expect(listed.text).toContain("Guest bedroom");
    // every window that watches the house hears each step, as it was logged
    for (const heard of [mine, other]) {
      const steps = heard.filter((e) => e.type === "turn.step");
      expect(steps).toHaveLength(1);
      expect(steps[0]).toMatchObject({ type: "turn.step", id: "house_a", turn: "tu_1", steps: 1, step: { label: expect.any(String), commands: expect.any(Array) } });
    }
    expect(entriesOf(other)).toEqual([]);

    await completeTestTurn(svc, "tu_1");
    const merged = await w1.request("turnMerge", { turn: "tu_1" });
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.seqs.length).toBeGreaterThan(0);
    expect(svc.turns!.has("tu_1")).toBe(false);
    // the entries the merge added come to every window as entries do (the one that asked included: the service did it, not the window)
    for (const heard of [mine, other]) {
      expect(entriesOf(heard).map((e) => e.seq)).toEqual(merged.seqs);
      expect(heard.filter((e) => e.type === "turn.ended")).toEqual([{ type: "turn.ended", id: "house_a", turn: "tu_1", how: "merged", seqs: merged.seqs }]);
    }
    const opened = (await w1.request("open", { id: "house_a" }))!;
    expect(opened.tip).toBe(merged.tip);
    expect(namesOf(opened.text)).toContain("Guest bedroom");
    await svc.flush();
    expect(namesOf(storage.texts.get("house_a")!)).toContain("Guest bedroom");
  });

  it("saves browser turn edits and undo before sending them and respects a move from another worker", async () => {
    const { storage, svc, history, level } = await started({ browser: true });
    const moving = new HouseService({ storage, host: "browser", browserMoves: true }).connect(() => undefined);
    const events: HouseEvent[] = [];
    const w = svc.connect((event) => events.push(event));
    await w.request("watch", { id: "house_a" });
    await w.request("turnOpen", { turn: "tu_practice", id: "house_a" });
    const added = await runTestAction(svc, { turn: "tu_practice", tool: "house_add_level", args: storey(level, "Practice room") });
    expect(added.ok, added.text).toBe(true);
    await completeTestTurn(svc, "tu_practice");

    const lock = { id: "house_a", key: "move-practice" };
    expect((await moving.request("moveFreeze", lock)).tip).toBe(tipOf(history));
    await expect(w.request("turnMerge", { turn: "tu_practice" })).rejects.toThrow(HOUSE_MOVING);
    expect(entriesOf(events)).toEqual([]);
    await moving.request("moveThaw", lock);
    expect(await w.request("turnMerge", { turn: "tu_practice" })).toMatchObject({ ok: true });
    expect(namesOf(storage.texts.get("house_a")!)).toContain("Practice room");

    await moving.request("moveFreeze", lock);
    await expect(w.request("turnRevert", { turn: "tu_practice", back: true })).rejects.toThrow(HOUSE_MOVING);
    expect(namesOf(storage.texts.get("house_a")!)).toContain("Practice room");
    await moving.request("moveThaw", lock);
    expect(await w.request("turnRevert", { turn: "tu_practice", back: true })).toMatchObject({ ok: true });
    expect(namesOf(storage.texts.get("house_a")!)).not.toContain("Practice room");
  });

  it("checks the layout copy on the service branch before publishing a turn", async () => {
    const { svc, history } = await started({ language: true });
    const w = svc.connect(() => undefined);
    await w.request("turnOpen", { turn: "tu_layout", id: "house_a" });
    const change = await runTestAction(svc, {
      turn: "tu_layout",
      tool: "house_change",
      args: { script: 'house.find("window")[0].widthMm += 100; return 1' },
    });
    expect(change.ok, change.text).toBe(true);
    expect(svc.turns!.list("house_a")[0]?.log).toHaveLength(0);
    expect((await w.request("open", { id: "house_a" }))!.tip).toBe(tipOf(history));
    await completeTestTurn(svc, "tu_layout");
    expect(svc.turns!.list("house_a")[0]?.log).toHaveLength(1);
    expect((await w.request("open", { id: "house_a" }))!.tip).toBe(tipOf(history));
    expect(await w.request("turnMerge", { turn: "tu_layout" })).toMatchObject({ ok: true, seqs: [expect.any(Number)] });
  });

  it("throws a discarded branch away: the house keeps nothing of it", async () => {
    const { svc, history, level } = await started();
    const heard: HouseEvent[] = [];
    const w = svc.connect((e) => heard.push(e));
    await w.request("watch", { id: "house_a" });
    await w.request("turnOpen", { turn: "tu_2", id: "house_a" });
    await runTestAction(svc, { turn: "tu_2", tool: "house_add_level", args: storey(level, "Study") });
    expect(await w.request("turnDiscard", { turn: "tu_2" })).toBe(true);
    expect(await w.request("turnDiscard", { turn: "tu_2" })).toBe(false);
    expect((await w.request("open", { id: "house_a" }))!.tip).toBe(tipOf(history));
    expect(entriesOf(heard)).toEqual([]);
    expect(heard.at(-1)).toMatchObject({ type: "turn.ended", turn: "tu_2", how: "discarded" });
    // a tool of a turn that is over is refused, not run on the house
    expect(await runTestAction(svc, { turn: "tu_2", tool: "house_inspect", args: {} })).toMatchObject({ ok: false });
  });

  it("keeps a turn on the house it was stamped with: a call that names another house is refused", async () => {
    const { svc, level } = await started();
    const w = svc.connect(() => undefined);
    await w.request("turnOpen", { turn: "tu_3", id: "house_a" });
    const runner = svc.houseTools;
    const refused = await runner.run({ type: "tool.call", threadId: "th", turnId: "tu_3", callId: "c1", itemId: "c1", tool: "house_add_level", args: storey(level, "Wrong house"), houseId: "house_b" }, quiet);
    expect(refused).toMatchObject({ ok: false, text: expect.stringContaining("another house") });
    const accepted = await runner.run({ type: "tool.call", threadId: "th", turnId: "tu_3", callId: "c2", itemId: "c2", tool: "house_inspect", args: {}, houseId: "house_a" }, quiet);
    expect(accepted?.ok).toBe(true);
    // a turn the service does not hold is not its to run: the host asks the window
    expect(runner.run({ type: "tool.call", threadId: "th", turnId: "tu_other", callId: "c3", itemId: "c3", tool: "house_inspect", args: {} }, quiet)).toBeNull();
  });

  it("holds a finished turn ready on its house until a window merges it (the service never merges by itself), and discards a stopped or failed one", async () => {
    const { svc, level } = await started();
    const heard: HouseEvent[] = [];
    const w = svc.connect((e) => heard.push(e));
    await w.request("watch", { id: "house_a" });
    await w.request("turnOpen", { turn: "tu_done", id: "house_a" });
    await runTestAction(svc, { turn: "tu_done", tool: "house_add_level", args: storey(level, "Finished") });
    await completeTestTurn(svc, "tu_done");
    // the AI is done, and the house has none of it yet: it waits for a window to merge it, and says so
    expect(svc.turns!.has("tu_done")).toBe(true);
    expect(namesOf((await w.request("open", { id: "house_a" }))!.text)).not.toContain("Finished");
    expect(heard.filter((e) => e.type === "turn.ready")).toEqual([{ type: "turn.ready", id: "house_a", turn: "tu_done", attended: true }]);
    expect((await w.request("turnList", { id: "house_a" }))[0]).toMatchObject({ turn: "tu_done", ready: true, attended: true });
    // what the AI asks of a finished turn is refused: it is over
    expect(await runTestAction(svc, { turn: "tu_done", tool: "house_inspect", args: {} })).toMatchObject({ ok: false, text: "That design pass has finished." });
    expect((await w.request("turnMerge", { turn: "tu_done" })).ok).toBe(true);
    expect(namesOf((await w.request("open", { id: "house_a" }))!.text)).toContain("Finished");
    // asked again (another window did it first), it is told so, never that there is no such turn
    expect(await w.request("turnMerge", { turn: "tu_done" })).toMatchObject({ ok: false, reason: "already-merged", seqs: [expect.any(Number)] });
    await w.request("turnOpen", { turn: "tu_stopped", id: "house_a" });
    await runTestAction(svc, { turn: "tu_stopped", tool: "house_add_level", args: storey(level, "Not wanted") });
    svc.houseTools.ended("tu_stopped", "interrupted");
    expect(svc.turns!.has("tu_stopped")).toBe(false);
    expect(namesOf((await w.request("open", { id: "house_a" }))!.text)).not.toContain("Not wanted");
  });

  it("lands the turn on the house as the person has made it since, and keeps both", async () => {
    const { svc, history, level } = await started();
    const w = svc.connect(() => undefined);
    await w.request("turnOpen", { turn: "tu_4", id: "house_a" });
    await runTestAction(svc, { turn: "tu_4", tool: "house_add_level", args: storey(level, "AI's room") });
    // the person goes on editing the main line while the turn runs
    const loaded = loadLive(houseText(HEADER, history));
    if (!loaded.ok) throw new Error(loaded.reason);
    const renamed = renameLive(loaded.live, "The person's name", "2026-11-18T10:00:00.000Z");
    const entry: Entry = renamed.history.entries.at(-1)!;
    expect(await w.request("append", { id: "house_a", base: tipOf(history), entries: [entry] })).toMatchObject({ ok: true });

    await completeTestTurn(svc, "tu_4");
    const merged = await w.request("turnMerge", { turn: "tu_4" });
    expect(merged.ok).toBe(true);
    const read = readHouseText((await w.request("open", { id: "house_a" }))!.text);
    expect(read.ok && read.history.head.name).toBe("The person's name");
    expect(namesOf((await w.request("open", { id: "house_a" }))!.text)).toContain("AI's room");
  });

  it("lands a conflicting finished branch with the person's name kept, and keeps nothing behind", async () => {
    const { svc, history } = await started();
    const w = svc.connect(() => undefined);
    await w.request("turnOpen", { turn: "tu_b", id: "house_a" });
    await runTestAction(svc, { turn: "tu_b", tool: "house_set_name", args: { name: "From B" } });
    const loaded = loadLive(houseText(HEADER, history));
    if (!loaded.ok) throw new Error(loaded.reason);
    const renamed = renameLive(loaded.live, "From the person");
    await w.request("append", { id: "house_a", base: tipOf(history), entries: renamed.history.entries.slice(history.entries.length) });
    await completeTestTurn(svc, "tu_b");
    expect(await w.request("turnMerge", { turn: "tu_b" })).toMatchObject({ ok: true });
    expect(svc.turns!.has("tu_b")).toBe(false);
    const saved = loadLive((await w.request("open", { id: "house_a" }))!.text);
    expect(saved.ok && saved.live.model.name).toBe("From the person");
  });

  it("takes a merged turn back, and puts it back, as entries on top of the house", async () => {
    const { svc, level } = await started();
    const w = svc.connect(() => undefined);
    await w.request("turnOpen", { turn: "tu_5", id: "house_a" });
    await runTestAction(svc, { turn: "tu_5", tool: "house_add_level", args: storey(level, "Temporary room") });

    await completeTestTurn(svc, "tu_5");
    const merged = await w.request("turnMerge", { turn: "tu_5" });
    expect(merged.ok).toBe(true);
    const back = await w.request("turnRevert", { turn: "tu_5", back: true });
    expect(back.ok).toBe(true);
    expect(namesOf((await w.request("open", { id: "house_a" }))!.text)).not.toContain("Temporary room");
    expect(await w.request("turnRevert", { turn: "tu_5", back: true })).toMatchObject({ ok: false, reason: "refused" });
    expect((await w.request("turnRevert", { turn: "tu_5", back: false })).ok).toBe(true);
    expect(namesOf((await w.request("open", { id: "house_a" }))!.text)).toContain("Temporary room");
    expect(await w.request("turnRevert", { turn: "tu_unknown", back: true })).toMatchObject({ ok: false, reason: "unknown-turn" });
  });

  it("gives a turn up when its house is deleted, and refuses a turn on a house that is not there", async () => {
    const { svc } = await started();
    const heard: HouseEvent[] = [];
    const w = svc.connect((e) => heard.push(e));
    await w.request("watch", { id: "house_a" });
    expect(await w.request("turnOpen", { turn: "tu_6", id: "nothing" })).toMatchObject({ ok: false, reason: "unknown-house" });
    await w.request("turnOpen", { turn: "tu_6", id: "house_a" });
    expect(await w.request("turnOpen", { turn: "tu_6", id: "house_a" })).toMatchObject({ ok: false, reason: "already-open" });
    await w.request("remove", { id: "house_a" });
    expect(svc.turns!.has("tu_6")).toBe(false);
    expect(heard.some((e) => e.type === "turn.ended" && e.how === "discarded")).toBe(true);
  });

  it("holds the house of a turn in memory, however many houses are opened after it", async () => {
    const { svc, history } = await started();
    const w = svc.connect(() => undefined);
    for (let i = 0; i < 9; i++) await w.request("create", { id: `extra_${i}`, name: `Extra ${i}`, text: houseText({ id: `extra_${i}`, createdAt: HEADER.createdAt }, history).replace(/"id":"house_a"/, `"id":"extra_${i}"`), copy: copyOf(`extra_${i}`, "x"), origin: "scratch" });
    await w.request("turnOpen", { turn: "tu_7", id: "house_a" });
    for (let i = 0; i < 9; i++) await w.request("open", { id: `extra_${i}` });
    expect(svc.turns!.holds("house_a")).toBe(true);

    await completeTestTurn(svc, "tu_7");
    const merged = await w.request("turnMerge", { turn: "tu_7" });
    expect(merged.ok).toBe(true);
  });

  it("says in its hello that it runs turns, except in a browser worker (until 2b-3b)", async () => {
    const desktop = new HouseService({ storage: new MemoryStorage(), host: "desktop", turns: (host) => new TurnRunner(host) });
    const browser = new HouseService({ storage: new MemoryStorage(), host: "browser" });
    expect((await desktop.connect(() => undefined).request("hello", {})).capabilities.turns).toBe(true);
    const worker = browser.connect(() => undefined);
    expect((await worker.request("hello", {})).capabilities.turns).toBe(false);
    // a host without the runner refuses a turn in words, answers no tool of its own, and ignores a turn's end
    await expect(worker.request("turnOpen", { turn: "t", id: "house_a" })).rejects.toThrow("does not run");
    expect(browser.houseTools.run({ type: "tool.call", threadId: "th", turnId: "t", callId: "c", itemId: "c", tool: "house_inspect", args: {} }, quiet)).toBeNull();
    expect(() => browser.houseTools.ended("t", "completed")).not.toThrow();
  });
});

describe("an action that was given up", () => {
  /** An action that renames the house, waits, and renames it again: a change in two parts, with time between them. */
  function slowService() {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const slow = {
      name: "house_slow_rename", namespace: "house", title: "Slow rename", description: "test", schema: z.object({}), mutates: true,
      run: async (ctx: { apply(c: never[], label: string): unknown }, _args: unknown) => {
        ctx.apply([asCommand("house.setName", { name: "Half done" })] as never[], "first part");
        await gate;
        ctx.apply([asCommand("house.setName", { name: "All done" })] as never[], "second part");
        return { ok: true, text: "done" };
      },
    };
    const tools = createToolCatalog([], { tools: [slow as never] });
    return { release, tools };
  }
  const call = (turnId: string, tool: string, callId: string) => ({ type: "tool.call" as const, threadId: "th", turnId, callId, itemId: callId, tool, args: {}, houseId: "house_a" });

  it("is taken back from the branch, and what it still tries to do afterwards does not land: a change the AI was told did not happen never gets merged", async () => {
    const { release, tools } = slowService();
    const storage = new MemoryStorage();
    const svc = new HouseService({ storage, host: "daemon", turns: (host) => new TurnRunner(host, { tools }), saveDelayMs: 0 });
    const history = loadHouse("slice");
    const heard: HouseEvent[] = [];
    const w = svc.connect((e) => heard.push(e));
    await w.request("create", { id: "house_a", name: history.head.name, text: houseText(HEADER, history), copy: copyOf("house_a", "x"), origin: "scratch" });
    await w.request("watch", { id: "house_a" });
    await w.request("turnOpen", { turn: "tu_slow", id: "house_a" });

    const gaveUp = new AbortController();
    const running = svc.houseTools.run(call("tu_slow", "house_slow_rename", "c1"), gaveUp.signal)!;
    await new Promise((r) => setTimeout(r, 20));
    // the first part is on the branch, and was told
    expect(heard.filter((e) => e.type === "turn.step")).toHaveLength(1);
    gaveUp.abort();
    // given up: the answer says it was not done, and the first part is off the branch, and the windows are told that
    expect(await running).toMatchObject({ ok: false, text: expect.stringContaining("Nothing of it was done") });
    expect(heard.filter((e) => e.type === "turn.rewound")).toEqual([{ type: "turn.rewound", id: "house_a", turn: "tu_slow", steps: 0 }]);
    // the action goes on in its tool, and tries its second part: it does not land
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(heard.filter((e) => e.type === "turn.step")).toHaveLength(1);
    // the turn goes on, and what it merges has none of it

    await completeTestTurn(svc, "tu_slow");
    const merged = await w.request("turnMerge", { turn: "tu_slow" });
    expect(merged).toMatchObject({ ok: true, seqs: [] });
    const read = readHouseText((await w.request("open", { id: "house_a" }))!.text);
    expect(read.ok && read.history.head.name).toBe(history.head.name);
  });

  it("leaves the actions around it alone: one that finished before stays, one asked after it runs", async () => {
    const { release, tools } = slowService();
    const svc = new HouseService({ storage: new MemoryStorage(), host: "daemon", turns: (host) => new TurnRunner(host, { tools }), saveDelayMs: 0 });
    const history = loadHouse("slice");
    const w = svc.connect(() => undefined);
    await w.request("create", { id: "house_a", name: history.head.name, text: houseText(HEADER, history), copy: copyOf("house_a", "x"), origin: "scratch" });
    await w.request("turnOpen", { turn: "tu_mix", id: "house_a" });
    const never = new AbortController();
    expect((await svc.houseTools.run({ ...call("tu_mix", "house_set_name", "c0"), args: { name: "Kept" } }, never.signal)!).ok).toBe(true);
    const gaveUp = new AbortController();
    const slow = svc.houseTools.run(call("tu_mix", "house_slow_rename", "c1"), gaveUp.signal)!;
    // asked while the slow one runs: it waits its turn, and runs when that one is given up
    const after = svc.houseTools.run({ ...call("tu_mix", "house_inspect", "c2") }, never.signal)!;
    await new Promise((r) => setTimeout(r, 20));
    gaveUp.abort();
    expect((await slow).ok).toBe(false);
    const inspected = await after;
    expect(inspected.ok).toBe(true);
    expect(inspected.text).toContain("Kept");
    expect(inspected.text).not.toContain("Half done");
    release();

    await completeTestTurn(svc, "tu_mix");
    const merged = await w.request("turnMerge", { turn: "tu_mix" });
    expect(merged.ok && merged.seqs.length).toBeGreaterThan(0);
    const read = readHouseText((await w.request("open", { id: "house_a" }))!.text);
    expect(read.ok && read.history.head.name).toBe("Kept");
  });

  it("is not run at all when it was given up before its turn came", async () => {
    const { tools } = slowService();
    const svc = new HouseService({ storage: new MemoryStorage(), host: "daemon", turns: (host) => new TurnRunner(host, { tools }), saveDelayMs: 0 });
    const history = loadHouse("slice");
    const w = svc.connect(() => undefined);
    await w.request("create", { id: "house_a", name: history.head.name, text: houseText(HEADER, history), copy: copyOf("house_a", "x"), origin: "scratch" });
    await w.request("turnOpen", { turn: "tu_early", id: "house_a" });
    const gone = new AbortController();
    gone.abort();
    expect(await svc.houseTools.run(call("tu_early", "house_set_name", "c1"), gone.signal)!).toMatchObject({ ok: false });

    await completeTestTurn(svc, "tu_early");
    expect((await w.request("turnMerge", { turn: "tu_early" }))).toMatchObject({ ok: true, seqs: [] });
  });
});
