import "@/editor/studio-ready.fixtures";
// The end-of-pass check of a turn, where the turn is (2b-3d, first part): the studio's own rules over the turn's two houses.
import "@hearth/checks";
import { describe, expect, it, vi } from "vitest";
import { loadHouse } from "@hearth/compiler/testing";
import type { HouseModel } from "@/core/model/types";
import type { Issue } from "@/core/validation/types";
import { TurnSupervisor, type HouseTurnControl } from "@hearth/ai-loop";
import { collect, ScriptedAdapter, type ScriptStep } from "@hearth/ai-loop/testing";
import { loadLive, applyCommands, renameLive } from "@hearth/model/live";
import { createReduce } from "@/core/commands/reducer";
import { mergeCommandHandlers } from "@/core/registry";
import { ENGINE_SYSTEMS } from "@/systems/analysis-registry";
import { HouseService } from "./house-service";
import { houseText } from "./house-text";
import { MemoryStorage } from "./storage";
import { gateVerdict } from "./gate";
import { TurnRunner } from "./turns";
import type { StoredTurn, TurnStore } from "./turn-port";

const model = (name: string) => ({ id: "m", name, elements: {}, levels: [] }) as unknown as HouseModel;
const issue = (id: string, severity: Issue["severity"] = "error", blocking = true): Issue =>
  ({ id, code: id, severity, message: id, elementIds: [], ...(blocking ? { blocking: true } : {}) }) as unknown as Issue;

describe("the verdict", () => {
  it("does not check a turn that changed nothing, and gives the baseline to keep", () => {
    const v = gateVerdict({ before: model("a"), after: model("a"), changed: false, wholeHouse: false, count: 0, validate: () => [issue("old", "info", false)] });
    expect(v).toMatchObject({ checked: false, introduced: 0, continueRepair: false });
    expect(v.baseline).toHaveLength(1);
  });

  it("answers for what the request introduced, not for what the house already had", () => {
    const validate = (m: HouseModel) => (m.name === "before" ? [issue("old")] : [issue("old"), issue("new")]);
    const v = gateVerdict({ before: model("before"), after: model("after"), changed: true, wholeHouse: false, count: 0, validate });
    expect(v.checked).toBe(true);
    expect(v.introduced).toBe(1);
    expect(v.blockingIds).toEqual(["new"]);
    expect(v.continueRepair).toBe(true);
  });

  it("stops after the follow-ups it allows, and when a follow-up did not reduce what blocks", () => {
    const validate = (m: HouseModel) => (m.name === "before" ? [] : [issue("new")]);
    const input = { before: model("before"), after: model("after"), changed: true, wholeHouse: false, validate };
    expect(gateVerdict({ ...input, count: 2 }).continueRepair).toBe(false);
    expect(gateVerdict({ ...input, count: 1, previousBlocking: 1 }).continueRepair).toBe(false);
    expect(gateVerdict({ ...input, count: 1, previousBlocking: 3 }).continueRepair).toBe(true);
  });

  it("says in words that a sketch is early when a whole house lacks what a house has", () => {
    const v = gateVerdict({ before: model("a"), after: model("b"), changed: true, wholeHouse: true, count: 0, validate: () => [] });
    expect(v.checked).toBe(true);
    expect(v.note).toMatch(/early sketch/);
  });
});

const id = "house_review";
const root = "tu_request";
const threadId = "th_request";
const header = { id, createdAt: "2026-11-18T09:00:00.000Z" };
const history = loadHouse("slice");
const reduce = createReduce(mergeCommandHandlers(ENGINE_SYSTEMS)) as never;
const exit = { ...issue("exit"), title: "Exit blocked" };
const rename = (name: string): ScriptStep => ({ tool: "house_set_name", args: { name } });
const badName = (m: HouseModel) => m.name === "Result";
const withPersonal = (m: HouseModel) => m.levels.some((level) => level.id === "level_review_mine");
const startCommand = {
  type: "turn.start" as const, threadId, turnId: root, houseId: id, input: [{ type: "text" as const, text: "Adjust the design" }],
  houseContext: "", settings: { model: "scripted", effort: "low" },
};

function hold() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

async function fixture(validate: (model: HouseModel) => Issue[], scripts: ScriptStep[][], followUpMs?: number) {
  const storage = new MemoryStorage();
  const records = new Map<string, StoredTurn>();
  const turnStore: TurnStore = {
    list: async () => structuredClone([...records.values()]),
    write: async (value) => { records.set(value.turn, structuredClone(value)); },
    remove: async (turn) => { records.delete(turn); },
  };
  const spawn = () => new HouseService({ storage, host: "daemon", turns: (host) => new TurnRunner(host, { validate, followUpMs }), turnStore, saveDelayMs: 0 });
  const svc = spawn();
  const win = svc.connect(() => undefined);
  const provider = new ScriptedAdapter({ scripts });
  const output = collect();
  const supervisor = new TurnSupervisor({ adapters: [provider], houseTools: svc.houseTools, onEvent: output.onEvent });
  const text = houseText(header, history);
  const loaded = loadLive(text);
  if (!loaded.ok) throw new Error(loaded.reason);
  await win.request("create", { id, name: history.head.name, text, copy: loaded.live.model, origin: "scratch" });
  await win.request("turnOpen", { turn: root, id });
  const turns = () => win.request("turnList", { id });
  const ready = async () => {
    await vi.waitFor(async () => expect((await turns())[0]?.ready).toBe(true));
    return (await turns())[0]!;
  };
  const following = async () => {
    await vi.waitFor(async () => expect((await turns())[0]?.phase).toBe("following-up"));
    return (await turns())[0]!;
  };
  const house = async () => {
    const file = (await win.request("open", { id }))!;
    const read = loadLive(file.text);
    if (!read.ok) throw new Error(read.reason);
    return { file, live: read.live };
  };
  const change = async (edit: (live: Awaited<ReturnType<typeof house>>["live"]) => Awaited<ReturnType<typeof house>>["live"]) => {
    const { file, live } = await house();
    const next = edit(live);
    expect(await win.request("append", { id, base: file.tip, entries: next.history.entries.slice(file.seq) })).toMatchObject({ ok: true });
  };
  const addPersonal = () => change((live) => applyCommands(live, [{
    type: "level.add", payload: { level: { id: "level_review_mine", name: "Mine", elevationMm: 9000, heightMm: 2400, order: 9 } },
  }], reduce).live);
  const notes = () => output.events.flatMap((e) => e.type === "item.completed" && e.item.type === "agentMessage" ? [e.item.text] : []).join("\n");
  return { svc, win, turns, ready, following, supervisor, spawn, provider, records, house, change, addPersonal, notes, run: () => supervisor.handle(startCommand) };
}

describe("the service owns the request’s completion", () => {
  it("preserves completed edits when starting a follow-up throws", async () => {
    const f = await fixture((m) => badName(m) ? [exit] : [], []);
    const control: HouseTurnControl = { start: async () => { throw new Error("Provider unavailable."); }, stop: async () => true, say: vi.fn() };
    f.svc.houseTools.bind?.(startCommand, control);
    await f.svc.turns!.run(root, "house_set_name", { name: "Result" }, id);
    f.svc.houseTools.ended(root, "completed");
    const ready = await f.ready();
    expect(ready.carried).toEqual([root]);
    expect(control.say).toHaveBeenCalledWith(threadId, root, expect.stringContaining("Exit blocked"));
    expect(await f.win.request("turnMerge", { turn: ready.turn })).toMatchObject({ ok: true });
    expect((await f.house()).live.model.name).toBe("Result");
  });

  it("keeps the original work when a provider accepts a follow-up and then rejects it", async () => {
    const f = await fixture((m) => badName(m) ? [exit] : [], [[rename("Result")], [rename("Partial repair"), { fail: "Could not continue." }]]);
    await f.run();
    const ready = await f.ready();
    expect(ready.log).toHaveLength(1);
    expect(f.provider.seen.filter((c) => c.type === "turn.start")).toHaveLength(2);
    expect(f.notes()).toContain("Exit blocked");
    expect(await f.win.request("turnMerge", { turn: ready.turn })).toMatchObject({ ok: true });
    expect((await f.house()).live.model.name).toBe("Result");
  });

  it("starts a follow-up despite the opener disappearing, and only lands when a window asks", async () => {
    const continuation = hold();
    const first = hold();
    const f = await fixture((m) => badName(m) ? [exit] : [], [[rename("Result"), { wait: first.wait }], [{ wait: continuation.wait }, rename("Repaired")]]);
    const running = f.run();
    await vi.waitFor(() => expect(f.provider.toolResults).toHaveLength(1));
    f.win.close();
    first.release();
    await running;
    try {
      await f.following();
      expect((await f.house()).live.model.name).toBe(history.head.name);
    } finally {
      continuation.release();
    }
    const ready = await f.ready();
    expect((await f.house()).live.model.name).toBe(history.head.name);
    const other = f.svc.connect(() => undefined);
    expect(await other.request("turnMerge", { turn: ready.turn })).toMatchObject({ ok: true });
    expect((await f.house()).live.model.name).toBe("Repaired");
  });

  it("rechecks a different revision before merging it", async () => {
    const continuation = hold();
    const f = await fixture((m) => badName(m) && withPersonal(m) ? [exit] : [], [[rename("Result")], [{ wait: continuation.wait }, rename("Repaired")]]);
    await f.run();
    await f.ready();
    await f.addPersonal();
    try {
      expect(await f.win.request("turnMerge", { turn: root })).toMatchObject({ ok: false, reason: "checking" });
      await f.following();
      expect((await f.house()).live.model.name).toBe(history.head.name);
    } finally {
      continuation.release();
    }
    const ready = await f.ready();
    expect(await f.win.request("turnMerge", { turn: ready.turn })).toMatchObject({ ok: true });
    expect((await f.house()).live.model).toMatchObject({ name: "Repaired" });
    expect(withPersonal((await f.house()).live.model)).toBe(true);
  });

  it("refuses to begin a different request while a follow-up works", async () => {
    const continuation = hold();
    const f = await fixture((m) => badName(m) ? [exit] : [], [[rename("Result")], [{ wait: continuation.wait }, rename("Repaired")]]);
    await f.run();
    try {
      const followUp = await f.following();
      const other = f.svc.connect(() => undefined);
      expect(await other.request("turnOpen", { turn: "tu_other", id })).toMatchObject({ ok: false, reason: "house-busy" });
      expect(await other.request("turnMerge", { turn: followUp.turn })).toMatchObject({ ok: false, reason: "checking" });
      expect((await f.house()).live.model.name).toBe(history.head.name);
    } finally {
      continuation.release();
    }
    await f.ready();
  });

  it("finds a blocker reintroduced by the branch after the person fixes it", async () => {
    const continuation = hold();
    const returns = { ...issue("returns"), title: "Reintroduced exit blockage" };
    const mine = { ...issue("mine"), title: "Unrelated edit by the person" };
    const f = await fixture((m) => [
      ...(badName(m) ? [exit] : []),
      ...(badName(m) || !withPersonal(m) ? [returns] : []),
      ...(withPersonal(m) ? [mine] : []),
    ], [[rename("Result")], [{ wait: continuation.wait }]]);
    await f.run();
    try {
      await f.following();
      await f.addPersonal();
    } finally {
      continuation.release();
    }
    await f.ready();
    expect(f.notes()).toContain("Reintroduced exit blockage");
    expect(f.notes()).not.toContain("Unrelated edit by the person");
  });

  it("times out a follow-up and keeps the original work ready with a note", async () => {
    const continuation = hold();
    const sample = loadLive(houseText(header, history));
    if (!sample.ok) throw new Error(sample.reason);
    const level = sample.live.model.levels.at(-1)!;
    const heightMm = level.heightMm + 120;
    const raise: ScriptStep = { tool: "house_update_level", args: { id: level.id, patch: { heightMm } } };
    const f = await fixture((m) => badName(m) ? [exit] : [], [[raise, rename("Result")], [{ wait: continuation.wait }]], 35);
    try {
      await f.run();
      const ready = await f.ready();
      expect(ready.carried).toEqual([root]);
      expect(f.notes()).toContain("I couldn't finish the design check");
      expect(await f.win.request("turnMerge", { turn: ready.turn })).toMatchObject({ ok: true });
      const saved = (await f.house()).live;
      expect(saved.model.name).toBe("Result");
      expect(saved.model.levels.find((l) => l.id === level.id)?.heightMm).toBe(heightMm);
    } finally {
      continuation.release();
    }
  });

  it("puts the person's values back when the repair of a stop is given up, and says which", async () => {
    const first = hold(), continuation = hold();
    const sample = loadLive(houseText(header, history));
    if (!sample.ok) throw new Error(sample.reason);
    const level = sample.live.model.levels.at(-1)!;
    const heightMm = level.heightMm + 120;
    const raise: ScriptStep = { tool: "house_update_level", args: { id: level.id, patch: { heightMm } } };
    const f = await fixture(() => [], [[raise, { wait: first.wait }, rename("The AI's name")], [{ wait: continuation.wait }]], 35);
    try {
      const running = f.run();
      await vi.waitFor(() => expect(f.provider.toolResults).toHaveLength(1));
      // the person renames the house while the AI works; the AI renames it too
      await f.change((live) => renameLive(live, "The person's name"));
      first.release();
      await running;
      const ready = await f.ready();
      expect(f.notes()).toContain("I couldn't finish the design check");
      expect(f.notes()).toContain("You changed the house's name while I was working");
      expect(await f.win.request("turnMerge", { turn: ready.turn })).toMatchObject({ ok: true });
      const saved = (await f.house()).live;
      expect(saved.model.name).toBe("The person's name");
      expect(saved.model.levels.find((l) => l.id === level.id)?.heightMm).toBe(heightMm);
    } finally {
      first.release();
      continuation.release();
    }
  });

  it("still lands a finished pass that met the person's changes after the app was closed and opened again", async () => {
    const first = hold(), continuation = hold();
    const sample = loadLive(houseText(header, history));
    if (!sample.ok) throw new Error(sample.reason);
    const level = sample.live.model.levels.at(-1)!;
    const heightMm = level.heightMm + 120;
    const raise: ScriptStep = { tool: "house_update_level", args: { id: level.id, patch: { heightMm } } };
    const f = await fixture(() => [], [[raise, { wait: first.wait }, rename("The AI's name")], [{ wait: continuation.wait }]], 35);
    try {
      const running = f.run();
      await vi.waitFor(() => expect(f.provider.toolResults).toHaveLength(1));
      await f.change((live) => renameLive(live, "The person's name"));
      first.release();
      await running;
      const ready = await f.ready();
      await f.svc.flush();
      const again = f.spawn().connect(() => undefined);
      await vi.waitFor(async () => expect((await again.request("turnList", { id }))[0]?.ready).toBe(true));
      expect(await again.request("turnMerge", { turn: ready.turn })).toMatchObject({ ok: true });
      const read = loadLive((await again.request("open", { id }))!.text);
      if (!read.ok) throw new Error(read.reason);
      expect(read.live.model.name).toBe("The person's name");
      expect(read.live.model.levels.find((l) => l.id === level.id)?.heightMm).toBe(heightMm);
    } finally {
      first.release();
      continuation.release();
    }
  });

  it("keeps the work to look over when validation fails and cannot merge an unchecked revision", async () => {
    const f = await fixture(() => { throw new Error("Validation failed."); }, [[rename("Result")]]);
    await f.run();
    await vi.waitFor(async () => expect((await f.turns())[0]?.stop?.code).toBe("turn.check-incomplete"));
    expect(f.notes()).toContain("My changes are still here to look over.");
    expect(await f.win.request("turnMerge", { turn: root })).toMatchObject({ ok: false, reason: "checking" });
    expect((await f.house()).live.model.name).toBe(history.head.name);
  });
});
