import { completeTestTurn, waitForReady } from "./turn-test-fixtures";
// A turn's branch is kept while it runs, so that quitting the app ends the turn and keeps its branch, unmerged.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadHouse } from "@hearth/compiler/testing";
import { turnCounter } from "@hearth/model/turn";
import { HouseService } from "./house-service";
import { houseText, readHouseText } from "./house-text";
import { MemoryStorage } from "./storage";
import { LazyTurnPort, type StoredTurn, type TurnStore } from "./turn-port";
import { TurnRunner } from "./turns";
import { FileTurnStore } from "./hosts/turn-files";
import type { HouseEvent } from "./protocol";

const HEADER = { id: "house_a", createdAt: "2026-11-18T09:00:00.000Z" };
const copyOf = () => ({ id: "house_a", name: "x", elements: {}, levels: [] }) as never;
const quiet = new AbortController().signal;
const call = (turnId: string, tool: string, args: unknown, callId = "c") => ({ type: "tool.call" as const, threadId: "th", turnId, callId, itemId: callId, tool, args, houseId: "house_a" });

class MemoryTurnStore implements TurnStore {
  readonly kept = new Map<string, StoredTurn>();
  async write(turn: StoredTurn) { this.kept.set(turn.turn, structuredClone(turn)); }
  async remove(turn: string) { this.kept.delete(turn); }
  async list() { return [...this.kept.values()].map((t) => structuredClone(t)); }
}

const levelNames = (text: string) => {
  const read = readHouseText(text);
  if (!read.ok) throw new Error(read.reason);
  return Object.values(read.history.head.storeys).map((l) => (l as { name?: string }).name);
};

async function lifeOf(storage: MemoryStorage, turnStore: TurnStore, first = false) {
  const svc = new HouseService({ storage, host: "daemon", turns: (host) => new TurnRunner(host), turnStore, saveDelayMs: 0 });
  const events: HouseEvent[] = [];
  const window = svc.connect((e) => events.push(e));
  if (first) {
    const history = loadHouse("slice");
    await window.request("create", { id: "house_a", name: history.head.name, text: houseText(HEADER, history), copy: copyOf(), origin: "scratch" });
  }
  await window.request("watch", { id: "house_a" });
  return { svc, window, events };
}

describe("a turn that was running when the app was closed", () => {
  it("is built again from its steps and the house: its work is there, unmerged, and the AI that made it is not", async () => {
    const storage = new MemoryStorage(), turnStore = new MemoryTurnStore();
    const one = await lifeOf(storage, turnStore, true);
    await one.window.request("turnOpen", { turn: "tu_q", id: "house_a", label: "Add a floor" });
    expect((await one.svc.houseTools.run(call("tu_q", "house_add_level", { name: "Attic", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet)!).ok).toBe(true);
    await one.svc.flush();
    expect(turnStore.kept.get("tu_q")).toMatchObject({ house: "house_a", label: "Add a floor", log: [expect.objectContaining({ commands: expect.any(Array), at: expect.any(String) })] });

    // the app is closed and opened again: a service of its own on the same houses and the same kept turns
    const two = await lifeOf(storage, turnStore);
    const listed = await two.window.request("turnList", { id: "house_a" });
    expect(listed).toEqual([expect.objectContaining({ turn: "tu_q", id: "house_a", label: "Add a floor", alive: false, stop: { code: "turn.interrupted", ids: [] }, log: [expect.anything()] })]);
    // the house has none of it, and the AI cannot go on with it
    expect(levelNames((await two.window.request("open", { id: "house_a" }))!.text)).not.toContain("Attic");
    expect(await two.svc.houseTools.run(call("tu_q", "house_inspect", {}), quiet)!).toMatchObject({ ok: false });
    // the dead turn's end (the loop closes a turn the app left open) does not take the branch away
    two.svc.houseTools.ended("tu_q", "interrupted");
    expect(await two.window.request("turnList", { id: "house_a" })).toHaveLength(1);
    // the person can keep it: it merges like any turn
    expect(await two.window.request("turnMerge", { turn: "tu_q" })).toMatchObject({ ok: false, reason: "checking" });
    await waitForReady(two.svc, "tu_q");
    const merged = await two.window.request("turnMerge", { turn: "tu_q" });
    expect(merged.ok).toBe(true);
    expect(levelNames((await two.window.request("open", { id: "house_a" }))!.text)).toContain("Attic");
    expect(turnStore.kept.size).toBe(0);
  });

  it("takes back and restores a carried design pass after the service restarts", async () => {
    const storage = new MemoryStorage(), turnStore = new MemoryTurnStore();
    const one = await lifeOf(storage, turnStore, true);
    await one.window.request("turnOpen", { turn: "tu_original", id: "house_a" });
    expect((await one.svc.houseTools.run(call("tu_original", "house_add_level", {
      name: "Carried attic", elevationMm: 5400, heightMm: 2400, order: 5,
    }), quiet)!).ok).toBe(true);
    expect(one.svc.turns!.handOver("tu_original", "tu_followup")).toBe(true);
    expect((await one.svc.houseTools.run(call("tu_followup", "house_set_name", { name: "A carried design" }, "rename"), quiet)!).ok).toBe(true);
    const original = (await one.window.request("open", { id: "house_a" }))!;
    await completeTestTurn(one.svc, "tu_followup");
    await one.svc.flush();
    expect(turnStore.kept.get("tu_followup")?.ready).toBe(true);
    const restarted = await lifeOf(storage, turnStore);
    expect(await restarted.window.request("turnMerge", { turn: "tu_followup" })).toMatchObject({ ok: true });
    const saved = readHouseText((await restarted.window.request("open", { id: "house_a" }))!.text);
    expect(saved.ok && saved.history.entries[original.seq]).toMatchObject({ kind: "tx", tx: { id: `sh${turnCounter("tu_original")}` } });
    expect(turnStore.kept.size).toBe(0);

    let loads = 0;
    const worker = new HouseService({
      storage, turnStore, host: "browser", saveDelayMs: 0,
      turns: (host) => new LazyTurnPort(host, async () => { loads++; return (inner) => new TurnRunner(inner); }),
    });
    const two = worker.connect(() => undefined);
    expect(await two.request("turnList", { id: "house_a" })).toEqual([]);
    expect(loads).toBe(0);
    const takeBack = { id: "house_a", turn: "tu_followup", back: true };
    expect(await two.request("turnRevert", takeBack)).toMatchObject({ ok: true });
    expect(loads).toBe(1);
    const takenBack = (await two.request("open", { id: "house_a" }))!;
    expect(levelNames(takenBack.text)).not.toContain("Carried attic");
    expect(readHouseText(takenBack.text)).toMatchObject({ ok: true, history: { head: { name: loadHouse("slice").head.name } } });
    expect(takenBack.seq).toBeGreaterThan(original.seq);
    await worker.flush();

    const three = await lifeOf(storage, turnStore);
    expect(await three.window.request("turnRevert", takeBack)).toMatchObject({ ok: false, reason: "refused" });
    const putBack = { id: "house_a", turn: "tu_original", back: false };
    expect(await three.window.request("turnRevert", putBack)).toMatchObject({ ok: true });
    const restored = (await three.window.request("open", { id: "house_a" }))!;
    expect(levelNames(restored.text)).toContain("Carried attic");
    expect(readHouseText(restored.text)).toMatchObject({ ok: true, history: { head: { name: "A carried design" } } });
    await three.svc.flush();

    const four = await lifeOf(storage, turnStore);
    expect(await four.window.request("turnRevert", putBack)).toMatchObject({ ok: false, reason: "refused" });
    expect(await four.window.request("turnRevert", takeBack)).toMatchObject({ ok: true });
  });

  it("does not reopen a design pass saved before its old turn record could be removed", async () => {
    const storage = new MemoryStorage(), turnStore = new MemoryTurnStore();
    const one = await lifeOf(storage, turnStore, true);
    await one.window.request("turnOpen", { turn: "tu_finished", id: "house_a" });
    expect((await one.svc.houseTools.run(call("tu_finished", "house_set_name", { name: "Saved" }), quiet)!).ok).toBe(true);
    await completeTestTurn(one.svc, "tu_finished");
    await one.svc.flush();
    const left = turnStore.kept.get("tu_finished")!;
    expect(left.ready).toBe(true);
    expect(await one.window.request("turnMerge", { turn: "tu_finished" })).toMatchObject({ ok: true });
    await one.svc.flush();
    await turnStore.write(left);

    const two = await lifeOf(storage, turnStore);
    expect(await two.window.request("turnList", { id: "house_a" })).toEqual([]);
    expect(turnStore.kept.has("tu_finished")).toBe(false);
    expect(await two.window.request("turnOpen", { turn: "tu_next", id: "house_a" })).toMatchObject({ ok: true });
  });

  it("is thrown away on request: the branch the last run kept is built again first, so that a window can discard what the service has not loaded yet", async () => {
    const storage = new MemoryStorage(), turnStore = new MemoryTurnStore();
    const one = await lifeOf(storage, turnStore, true);
    await one.window.request("turnOpen", { turn: "tu_old", id: "house_a" });
    await one.svc.houseTools.run(call("tu_old", "house_add_level", { name: "Old", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    await one.svc.flush();
    const two = await lifeOf(storage, turnStore);
    // (nothing asked for the list: the discard itself is the first request of this life)
    expect(await two.window.request("turnDiscard", { turn: "tu_old" })).toBe(true);
    expect(turnStore.kept.size).toBe(0);
    expect(await two.window.request("turnList", { id: "house_a" })).toEqual([]);
  });

  it("is set aside by the next design pass on that house only once the host has accepted it, and the chat is told in plain words", async () => {
    const storage = new MemoryStorage(), turnStore = new MemoryTurnStore();
    const one = await lifeOf(storage, turnStore, true);
    await one.window.request("turnOpen", { turn: "tu_old", id: "house_a" });
    await one.svc.houseTools.run(call("tu_old", "house_add_level", { name: "Old", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    await one.svc.flush();
    const two = await lifeOf(storage, turnStore);
    await two.window.request("turnOpen", { turn: "tu_new", id: "house_a" });
    // asked for, but the host has not accepted it: nothing was set aside
    expect((await two.window.request("turnList", { id: "house_a" })).map((t) => t.turn).sort()).toEqual(["tu_new", "tu_old"]);
    expect(turnStore.kept.has("tu_old")).toBe(true);
    expect(two.svc.houseTools.started!("tu_new", "house_a")).toBe("The unfinished changes from the stopped request were set aside.");
    expect((await two.window.request("turnList", { id: "house_a" })).map((t) => t.turn)).toEqual(["tu_new"]);
    expect(turnStore.kept.has("tu_old")).toBe(false);
    expect(two.events.some((e) => e.type === "turn.ended" && e.turn === "tu_old" && e.how === "discarded")).toBe(true);
    // and nothing more is said when there was nothing to set aside
    expect(two.svc.houseTools.started!("tu_new", "house_a")).toBeNull();
  });

  it("is forgotten when its house is gone, and when it ends", async () => {
    const storage = new MemoryStorage(), turnStore = new MemoryTurnStore();
    const one = await lifeOf(storage, turnStore, true);
    await one.window.request("turnOpen", { turn: "tu_end", id: "house_a" });
    await one.svc.houseTools.run(call("tu_end", "house_add_level", { name: "A", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    await one.svc.flush();
    expect(turnStore.kept.has("tu_end")).toBe(true);
    await completeTestTurn(one.svc, "tu_end");
    await new Promise((r) => setTimeout(r, 10));
    // finished: kept as ready (a restart finds it waiting to be merged), until a window merges it
    expect(turnStore.kept.get("tu_end")).toMatchObject({ ready: true });
    expect((await one.window.request("turnMerge", { turn: "tu_end" })).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
    expect(turnStore.kept.size).toBe(0);

    await one.window.request("turnOpen", { turn: "tu_gone", id: "house_a" });
    await one.svc.houseTools.run(call("tu_gone", "house_add_level", { name: "B", elevationMm: 8400, heightMm: 2400, order: 6 }), quiet);
    await one.window.request("remove", { id: "house_a" });
    await new Promise((r) => setTimeout(r, 10));
    expect(turnStore.kept.size).toBe(0);
  });
});

describe("a turn the opener ends", () => {
  it("is kept when the AI finishes, until the opener merges it; and thrown away when the AI is stopped", async () => {
    const storage = new MemoryStorage(), turnStore = new MemoryTurnStore();
    const { svc, window, events } = await lifeOf(storage, turnStore, true);
    await window.request("turnOpen", { turn: "tu_hold", id: "house_a" });
    await svc.houseTools.run(call("tu_hold", "house_add_level", { name: "Held", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    await completeTestTurn(svc, "tu_hold");
    expect(svc.turns!.has("tu_hold")).toBe(true);
    expect(events.some((e) => e.type === "turn.ended")).toBe(false);
    expect((await window.request("turnMerge", { turn: "tu_hold" })).ok).toBe(true);

    await window.request("turnOpen", { turn: "tu_halt", id: "house_a" });
    svc.houseTools.ended("tu_halt", "interrupted");
    expect(svc.turns!.has("tu_halt")).toBe(false);
  });

  it("is never merged by the service itself, not even with no window at all: it waits ready, and a new pass waits for a window to land it", async () => {
    const storage = new MemoryStorage(), turnStore = new MemoryTurnStore();
    const { svc, window } = await lifeOf(storage, turnStore, true);
    await window.request("turnOpen", { turn: "tu_alone", id: "house_a" });
    await svc.houseTools.run(call("tu_alone", "house_add_level", { name: "Alone", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    await window.request("unwatch", { id: "house_a" });
    await completeTestTurn(svc, "tu_alone");
    await svc.flush();
    expect(svc.turns!.has("tu_alone")).toBe(true);
    expect(levelNames((await window.request("open", { id: "house_a" }))!.text)).not.toContain("Alone");
    // a restart keeps it ready, not "stopped": the AI had finished
    const again = await lifeOf(storage, turnStore);
    expect(await again.window.request("turnList", { id: "house_a" })).toEqual([expect.objectContaining({ turn: "tu_alone", ready: true, alive: false, stop: null })]);
    expect(await again.window.request("turnOpen", { turn: "tu_next", id: "house_a" })).toMatchObject({ ok: false, reason: "house-busy" });
    expect(await again.window.request("turnMerge", { turn: "tu_alone" })).toMatchObject({ ok: true });
    await again.window.request("turnOpen", { turn: "tu_next", id: "house_a" });
    expect(levelNames((await again.window.request("open", { id: "house_a" }))!.text)).toContain("Alone");
    expect((await again.window.request("turnList", { id: "house_a" })).map((t) => t.turn)).toEqual(["tu_next"]);
  });

  it("says when the window that began a finished turn is gone, so that another one that holds the house takes it", async () => {
    const { svc } = await lifeOf(new MemoryStorage(), new MemoryTurnStore(), true);
    const a = svc.connect(() => undefined);
    const heard: HouseEvent[] = [];
    const b = svc.connect((e) => heard.push(e));
    await b.request("watch", { id: "house_a" });
    await a.request("turnOpen", { turn: "tu_orphan", id: "house_a" });
    await completeTestTurn(svc, "tu_orphan");
    expect(heard.filter((e) => e.type === "turn.ready")).toEqual([{ type: "turn.ready", id: "house_a", turn: "tu_orphan", attended: true }]);
    a.close();
    expect(heard.filter((e) => e.type === "turn.ready").at(-1)).toEqual({ type: "turn.ready", id: "house_a", turn: "tu_orphan", attended: false });
    expect((await b.request("turnList", { id: "house_a" }))[0]).toMatchObject({ ready: true, attended: false });
    expect((await b.request("turnMerge", { turn: "tu_orphan" })).ok).toBe(true);
  });

  it("hands its branch to the follow-up turn of the same request, and tells the windows", async () => {
    const { svc, window, events } = await lifeOf(new MemoryStorage(), new MemoryTurnStore(), true);
    await window.request("turnOpen", { turn: "tu_a", id: "house_a" });
    await svc.houseTools.run(call("tu_a", "house_add_level", { name: "Carried", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    expect(svc.turns!.handOver("tu_a", "tu_b")).toBe(true);
    expect(svc.turns!.handOver("tu_a", "tu_c")).toBe(false);
    expect(events.at(-1)).toEqual({ type: "turn.handed", id: "house_a", from: "tu_a", to: "tu_b" });
    expect(await window.request("turnList", { id: "house_a" })).toEqual([expect.objectContaining({ turn: "tu_b", log: [expect.anything()] })]);
    expect((await svc.houseTools.run(call("tu_b", "house_inspect", {}), quiet)!).text).toContain("Carried");
  });
});

describe("the turn runner in a worker", () => {
  it("is loaded when a turn is first opened, and not before; a store with nothing kept loads nothing", async () => {
    let loads = 0;
    const turnStore = new MemoryTurnStore();
    const svc = new HouseService({
      storage: new MemoryStorage(),
      host: "browser",
      turnStore,
      saveDelayMs: 0,
      turns: (host) => new LazyTurnPort(host, async () => { loads++; return (inner) => new TurnRunner(inner); }),
    });
    const w = svc.connect(() => undefined);
    const history = loadHouse("slice");
    await w.request("create", { id: "house_a", name: history.head.name, text: houseText(HEADER, history), copy: copyOf(), origin: "scratch" });
    expect((await w.request("hello", {})).capabilities.turns).toBe(true);
    expect(await w.request("turnList", {})).toEqual([]);
    expect(svc.houseTools.run(call("tu_x", "house_inspect", {}), quiet)).toBeNull();
    await w.request("flush", {});
    expect(loads).toBe(0);
    expect(await w.request("turnOpen", { turn: "tu_w", id: "house_a" })).toMatchObject({ ok: true });
    expect(loads).toBe(1);
    expect((await svc.houseTools.run(call("tu_w", "house_add_level", { name: "In a worker", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet)!).ok).toBe(true);
    await completeTestTurn(svc, "tu_w");
    expect((await w.request("turnMerge", { turn: "tu_w" })).ok).toBe(true);
    expect(loads).toBe(1);
  });

  it("is loaded to build again a turn an earlier run left, and only then", async () => {
    let loads = 0;
    const storage = new MemoryStorage(), turnStore = new MemoryTurnStore();
    const first = await lifeOf(storage, turnStore, true);
    await first.window.request("turnOpen", { turn: "tu_r", id: "house_a" });
    await first.svc.houseTools.run(call("tu_r", "house_add_level", { name: "Left", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    await first.svc.flush();
    const svc = new HouseService({ storage, host: "browser", turnStore, saveDelayMs: 0, turns: (host) => new LazyTurnPort(host, async () => { loads++; return (inner) => new TurnRunner(inner); }) });
    const w = svc.connect(() => undefined);
    expect((await w.request("turnList", { id: "house_a" })).map((t) => t.turn)).toEqual(["tu_r"]);
    expect(loads).toBe(1);
  });
});

describe("the turns kept in files", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });
  it("write whole, list, and remove; a file that is not a turn is left alone and not listed", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-turn-files-"));
    dirs.push(dir);
    const store = new FileTurnStore(path.join(dir, "turns"));
    expect(await store.list()).toEqual([]);
    const turn: StoredTurn = { turn: "tu/odd id", house: "house_a", label: "x", base: { seq: 3, revision: "abc" }, log: [] };
    await store.write(turn);
    await store.write({ ...turn, label: "again" });
    fs.writeFileSync(path.join(dir, "turns", "broken.json"), "{not json");
    expect(await store.list()).toEqual([{ ...turn, label: "again" }]);
    expect(fs.readdirSync(path.join(dir, "turns")).filter((n) => n.endsWith(".tmp"))).toEqual([]);
    await store.remove("tu/odd id");
    await store.remove("tu/odd id");
    expect(await store.list()).toEqual([]);
  });
});
