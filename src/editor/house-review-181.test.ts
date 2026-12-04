/**
 * Regression tests from the review of #181 (house service 2a) for what a window does with the service: it does not lose its own work when the service goes back to an older file, two tabs of
 * a browser with no shared worker keep both tabs' work, a house made through `create` is a house a backup can read, a browser that kept houses with a paired daemon waits for it, and houses kept
 * by older versions are brought in, once, in plain words where they cannot be.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Command } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { createEmptyHouse } from "@/core/samples/empty";
import { inProcessTransport, type Transport } from "@/service/client";
import { HouseService } from "@/service/house-service";
import { IdbStorage } from "@/service/hosts/idb-storage";
import { fakeIndexedDb } from "@/service/hosts/idb-fake.test-support";
import { readHouseText } from "@/service/house-text";
import { MemoryStorage } from "@/service/storage";
import { HouseSync } from "./house-sync";
import { DAEMON_DOWN, pickTransport, ReconnectingLink, type HouseLink, type PickDeps } from "./house-link";
import { memoryHouseLink } from "./house-link-memory";
import { legacyNotice, moveLegacyBrowserHouses } from "./browser-legacy";
import { adoptOld, applyLive, loadLiveParts, loadLiveText, type Live } from "./live-session";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;
const wall = (id: string, levelId: string, y: number): Command => ({ type: "architecture.addWall", payload: { id, levelId, a: { x: 0, y }, b: { x: 5000, y } } });
const walls = (live: Live) => Object.keys(live.history.head.walls).sort();
const until = async (check: () => boolean | Promise<boolean>, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("Waited, and it did not come about.");
};

function windowOn(link: HouseLink, options: { copyDelayMs?: number } = {}) {
  const held = new Map<string, Live>();
  const log = { status: [] as unknown[], adopted: [] as string[] };
  const sync = new HouseSync({
    link: () => link,
    liveOf: (id) => held.get(id) ?? null,
    adopt: (id, live) => {
      held.set(id, live);
      log.adopted.push(id);
    },
    removed: (id) => void held.delete(id),
    status: (state) => log.status.push(state),
    copyDelayMs: options.copyDelayMs ?? 5,
  });
  const edit = (id: string, command: Command) => {
    held.set(id, applyLive(held.get(id)!, [command], reduce, "Edit").live);
    sync.touch(id);
  };
  const messages = () => log.status.filter((s): s is { message: string } => typeof s === "object" && s !== null);
  return { held, sync, log, edit, messages };
}

function newHouse(id: string) {
  const adopted = adoptOld({ ...createEmptyHouse(), id, name: id });
  if (!adopted || !adopted.ok) throw new Error("no house");
  return { live: adopted.live, level: adopted.live.model.levels[0]!.id };
}

beforeAll(async () => {
  await loadLiveParts();
});

describe("a service that went back to an older file does not make the window lose its work (finding 3)", () => {
  it("sends again what the restarted service lacks, instead of replacing the window's house with the older one", async () => {
    const storage = new MemoryStorage();
    // the service acknowledges an entry a moment before it is on disk: here, a long moment
    let service = new HouseService({ storage, host: "browser", saveDelayMs: 600_000 });
    let transport: Transport | null = null;
    const link = new ReconnectingLink(async () => (transport = inProcessTransport(service)), 5);
    const a = windowOn(link);
    const { live, level } = newHouse("house_crash");
    a.held.set("house_crash", live);
    a.edit("house_crash", wall("w1", level, 0));
    await a.sync.flushAll();
    // w1 is on disk (made with the house); w2 and w3 are acknowledged and only in the service's memory
    a.edit("house_crash", wall("w2", level, 3000));
    await a.sync.flushAll();
    a.edit("house_crash", wall("w3", level, 6000));
    await a.sync.flushAll();
    expect(readHouseText(storage.texts.get("house_crash")!).ok && Object.keys((readHouseText(storage.texts.get("house_crash")!) as { history: { head: { walls: object } } }).history.head.walls)).toEqual(["w1"]);
    // the daemon is killed and starts again from disk
    service = new HouseService({ storage, host: "browser", saveDelayMs: 0 });
    transport!.close();
    await until(async () => (await link.request("open", { id: "house_crash" }))?.seq === 3);
    expect(walls(a.held.get("house_crash")!)).toEqual(["w1", "w2", "w3"]);
    // and the next edit is taken, not told it is unrelated
    a.edit("house_crash", wall("w4", level, 9000));
    await a.sync.flushAll();
    const kept = loadLiveText((await link.request("open", { id: "house_crash" }))!.text);
    expect(kept.ok && walls(kept.live)).toEqual(["w1", "w2", "w3", "w4"]);
    expect(walls(a.held.get("house_crash")!)).toEqual(["w1", "w2", "w3", "w4"]);
  });
});

describe("two tabs of a browser without a shared worker keep both tabs' work (finding 4)", () => {
  it("each tab's own service writes to the same store without overwriting the other's", async () => {
    const factory = fakeIndexedDb();
    const mk = () => new HouseService({ storage: new IdbStorage("hearth-houses", factory), host: "browser", saveDelayMs: 0, onError: () => undefined });
    const svcA = mk();
    const svcB = mk();
    const a = windowOn(memoryHouseLink(svcA));
    const b = windowOn(memoryHouseLink(svcB));
    const { live, level } = newHouse("house_tabs");
    a.held.set("house_tabs", live);
    a.edit("house_tabs", wall("w1", level, 0));
    await a.sync.flushAll();
    // tab B opens the house (its service reads the store)
    const file = (await memoryHouseLink(svcB).request("open", { id: "house_tabs" }))!;
    const read = loadLiveText(file.text);
    if (!read.ok) throw new Error(read.reason);
    b.held.set("house_tabs", read.live);
    await b.sync.track("house_tabs", file.tip);
    // both tabs edit at the same moment
    a.edit("house_tabs", wall("from-a", level, 3000));
    b.edit("house_tabs", wall("from-b", level, 6000));
    await Promise.all([a.sync.flushAll(), b.sync.flushAll()]);
    await until(async () => {
      const text = await new IdbStorage("hearth-houses", factory).readHistory("house_tabs");
      const kept = text ? loadLiveText(text) : null;
      return Boolean(kept?.ok && walls(kept.live).includes("from-a") && walls(kept.live).includes("from-b"));
    });
    // and a tab that was behind catches up on its next edit, losing nothing
    a.edit("house_tabs", wall("again-a", level, 9000));
    await a.sync.flushAll();
    await until(async () => {
      const kept = loadLiveText((await new IdbStorage("hearth-houses", factory).readHistory("house_tabs"))!);
      return kept.ok && walls(kept.live).length === 4;
    });
    const kept = loadLiveText((await new IdbStorage("hearth-houses", factory).readHistory("house_tabs"))!);
    expect(kept.ok && walls(kept.live)).toEqual(["again-a", "from-a", "from-b", "w1"]);
  });
});

describe("a failed write reaches the person (finding 5)", () => {
  it("the window says the house is not being kept, and says it is again once it is", async () => {
    const storage = new MemoryStorage();
    const service = new HouseService({ storage, host: "browser", saveDelayMs: 0, retryMs: 20, onError: () => undefined });
    const a = windowOn(memoryHouseLink(service));
    const { live, level } = newHouse("house_full");
    a.held.set("house_full", live);
    a.edit("house_full", wall("w1", level, 0));
    await a.sync.flushAll();
    expect(a.messages()).toEqual([]);
    storage.failWrites = Object.assign(new Error("full"), { name: "QuotaExceededError" });
    a.edit("house_full", wall("w2", level, 3000));
    await a.sync.flushAll();
    await until(() => a.messages().length > 0);
    expect(a.messages().at(-1)!.message).toMatch(/no room/i);
    storage.failWrites = null;
    await until(() => a.log.status.at(-1) === "ok");
    const kept = loadLiveText(storage.texts.get("house_full")!);
    expect(kept.ok && walls(kept.live)).toEqual(["w1", "w2"]);
  });
});

describe("a paired browser whose daemon is down at load waits for it (finding 6)", () => {
  const deps = (over: Partial<PickDeps> & { kept?: boolean } = {}): { deps: PickDeps; used: string[] } => {
    const used: string[] = [];
    let kept = over.kept ?? false;
    return {
      used,
      deps: {
        desktopEndpoint: async () => null,
        daemonEndpoint: async () => ({ url: "ws://127.0.0.1:1/agent", token: "t" }),
        connect: async () => { used.push("connect"); throw new Error("refused"); },
        worker: async () => { used.push("worker"); return {} as Transport; },
        keptWithDaemon: { get: () => kept, set: () => { kept = true; } },
        ...over,
      },
    };
  };

  it("does not open the browser's own helper, whose older copies would be edited in place of the real ones", async () => {
    const { deps: d, used } = deps({ kept: true });
    await expect(pickTransport(d, { chosen: null })).rejects.toThrow(DAEMON_DOWN);
    expect(used).toEqual(["connect"]);
  });

  it("a browser that never kept houses with a daemon still starts on its own helper when none is there", async () => {
    const { deps: d, used } = deps({ kept: false });
    await pickTransport(d, { chosen: null });
    expect(used).toEqual(["connect", "worker"]);
  });

  it("remembers that the daemon kept the houses once it has been reached", async () => {
    let kept = false;
    const { deps: d } = deps({ connect: async () => ({}) as Transport, keptWithDaemon: { get: () => kept, set: () => { kept = true; } } });
    await pickTransport(d, { chosen: null });
    expect(kept).toBe(true);
  });
});

describe("a house made through create is one a backup can read (finding 7)", () => {
  it("is made with the copy it is made with, and the copy is sent at once when the window is flushed (not after a quiet moment)", async () => {
    const storage = new MemoryStorage();
    const service = new HouseService({ storage, host: "desktop", saveDelayMs: 0 });
    // (a quiet moment that never comes in this test: only a flush can send the copy)
    const a = windowOn(memoryHouseLink(service), { copyDelayMs: 600_000 });
    const { live, level } = newHouse("house_backup");
    a.held.set("house_backup", live);
    a.edit("house_backup", wall("w1", level, 0));
    await a.sync.flushAll();
    const made = readHouseText(storage.texts.get("house_backup")!);
    if (!made.ok) throw new Error(made.reason);
    // the history says where its copy stands, so that it can be opened beside the copy and the copy is not mistaken for a stale one
    expect(made.header.copyRev).toBe(made.history.entries.at(-1)?.digest ?? made.history.base);
    expect(Object.keys(storage.copies.get("house_backup")!.elements ?? {}).length).toBeGreaterThan(0);
    a.edit("house_backup", wall("w2", level, 3000));
    await a.sync.flushAll();
    expect(storage.log).toContain("copy house_backup");
    const again = readHouseText(storage.texts.get("house_backup")!);
    expect(again.ok && again.header.copyRev).toBe(again.ok ? again.history.entries.at(-1)?.digest : undefined);
  });
});

describe("houses kept in a browser before the service are brought in, once (finding 2)", () => {
  const stash: Record<string, string> = {};
  beforeEach(() => {
    for (const k of Object.keys(stash)) delete stash[k];
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => stash[k] ?? null,
      setItem: (k: string, v: string) => void (stash[k] = v),
      removeItem: (k: string) => void delete stash[k],
    };
  });
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });
  const names = async (link: HouseLink) => (await link.request("list", {})).map((h) => h.name).sort();

  it("moves the single slot (hearth.house.v1) and the old browser library (hearth.library.*), leaving what was there where it was", async () => {
    const slot = { ...createEmptyHouse(), id: "house_slot", name: "Maple Court" };
    const lib = { ...createEmptyHouse(), id: "house_lib", name: "Library Lodge" };
    stash["hearth.house.v1"] = JSON.stringify({ v: 1, model: slot, editor: {} });
    stash["hearth.library.index.v1"] = JSON.stringify(["house_lib"]);
    stash["hearth.library.house_lib.house"] = JSON.stringify(lib);
    const before = { ...stash };
    const link = memoryHouseLink();
    const report = await moveLegacyBrowserHouses(link);
    expect(report?.moved.sort()).toEqual(["Library Lodge", "Maple Court"]);
    expect(await names(link)).toEqual(["Library Lodge", "Maple Court"]);
    // each is a house on a history now, and the old storage is untouched (apart from the note of which were tried)
    const file = (await link.request("open", { id: "house_slot" }))!;
    expect(loadLiveText(file.text).ok).toBe(true);
    for (const key of Object.keys(before)) expect(stash[key]).toBe(before[key]);
    // once: a second visit brings nothing in, and makes no second house
    expect(await moveLegacyBrowserHouses(link)).toBeNull();
    expect(await names(link)).toEqual(["Library Lodge", "Maple Court"]);
  });

  it("keeps a history that was kept beside the house (the person's undo and every edit), not just the copy", async () => {
    const { live, level } = newHouse("house_kept");
    const edited = applyLive(live, [wall("w1", level, 0)], reduce, "Edit").live;
    const { saveLiveText } = await import("./live-session");
    stash["hearth.house.v1"] = JSON.stringify({ v: 1, model: edited.model, editor: {} });
    stash["hearth.history.v1"] = JSON.stringify({ v: 1, houseId: "house_kept", tip: "x", file: saveLiveText(edited) });
    const link = memoryHouseLink();
    await moveLegacyBrowserHouses(link);
    const file = (await link.request("open", { id: "house_kept" }))!;
    const read = loadLiveText(file.text);
    expect(read.ok && read.live.history.entries.length).toBe(edited.history.entries.length);
  });

  it("names a house it could not bring in, and does not delete it", async () => {
    stash["hearth.library.index.v1"] = JSON.stringify(["house_bad"]);
    stash["hearth.library.house_bad.house"] = JSON.stringify({ name: "Broken Barn", id: "house_bad", elements: 7 });
    const link = memoryHouseLink();
    const report = await moveLegacyBrowserHouses(link);
    expect(report?.failed.map((f) => f.name)).toEqual(["Broken Barn"]);
    expect(legacyNotice(report)).toMatch(/Broken Barn[\s\S]*still saved in this browser/);
    expect(stash["hearth.library.house_bad.house"]).toBeDefined();
    expect(await names(link)).toEqual([]);
  });
});
