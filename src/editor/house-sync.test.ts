/**
 * Two windows on one house service: each is a replica (`HouseSync`) holding its own copy of the house. What one does reaches the other; a window that did not hear in time does its work again on top
 * of the other's, and the service keeps both. Real service, real histories, in memory.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Command } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { createEmptyHouse } from "@/core/samples/empty";
import { HouseService } from "@/service/house-service";
import { MemoryStorage } from "@/service/storage";
import { HouseSync } from "./house-sync";
import { type HouseLink } from "./house-link";
import { memoryHouseLink } from "./house-link-memory";
import { adoptOld, applyLive, loadLiveParts, type Live } from "./live-session";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;

/** One window: the house it holds, and the replica that keeps it in step with the service. */
function windowOn(service: HouseService, options: { deaf?: boolean } = {}) {
  const base = memoryHouseLink(service);
  // a window that has not heard of the other's work yet (the event is on its way)
  const link: HouseLink = options.deaf ? { ...base, onEvent: () => () => undefined, host: () => base.host(), request: (op, args) => base.request(op, args), onStatus: (l) => base.onStatus(l), watch: (id) => base.watch(id), unwatch: (id) => base.unwatch(id), answerAsks: (h) => base.answerAsks(h), offerScreen: (o) => base.offerScreen(o), close: () => base.close() } : base;
  const held = new Map<string, Live>();
  const log = { adopted: [] as Array<{ id: string; notice: string | null }>, removed: [] as string[], status: [] as unknown[] };
  const sync = new HouseSync({
    link: () => link,
    liveOf: (id) => held.get(id) ?? null,
    adopt: (id, live, notice) => {
      held.set(id, live);
      log.adopted.push({ id, notice });
    },
    removed: (id) => {
      held.delete(id);
      log.removed.push(id);
    },
    status: (state) => log.status.push(state),
    copyDelayMs: 5,
  });
  const edit = (id: string, command: Command, label = "Edit") => {
    const next = applyLive(held.get(id)!, [command], reduce, label);
    held.set(id, next.live);
    sync.touch(id);
  };
  return { held, sync, log, edit, link };
}

const wall = (id: string, levelId: string, y: number): Command => ({ type: "architecture.addWall", payload: { id, levelId, a: { x: 0, y }, b: { x: 5000, y } } });
const walls = (live: Live) => Object.keys(live.history.head.walls).sort();

describe("a window as a replica of the house service", () => {
  beforeAll(async () => {
    await loadLiveParts();
  });

  const start = async (options?: { b?: { deaf?: boolean }; host?: "browser" | "desktop" }) => {
    const storage = new MemoryStorage();
    const service = new HouseService({ storage, host: options?.host ?? "browser", saveDelayMs: 0 });
    const adopted = adoptOld({ ...createEmptyHouse(), id: "house_sync", name: "Sync house" });
    if (!adopted || !adopted.ok) throw new Error("no house");
    const a = windowOn(service);
    const b = windowOn(service, options?.b);
    a.held.set("house_sync", adopted.live);
    return { storage, service, a, b, level: adopted.live.model.levels[0]!.id };
  };

  it("makes a house the service does not know yet, from the first change", async () => {
    const { a, level, storage } = await start();
    a.edit("house_sync", wall("w1", level, 0));
    await a.sync.flushAll();
    expect(storage.log.some((l) => l.startsWith("create house_sync"))).toBe(true);
    expect(a.log.status).not.toContainEqual(expect.objectContaining({ message: expect.anything() }));
    const kept = await a.link.request("open", { id: "house_sync" });
    expect(kept?.seq).toBe(1);
  });

  it("tells the other window what one did, and the other window shows it", async () => {
    const { a, b, level } = await start();
    a.edit("house_sync", wall("w1", level, 0));
    await a.sync.flushAll();
    const file = (await b.link.request("open", { id: "house_sync" }))!;
    const { loadLiveText } = await import("./live-session");
    const read = loadLiveText(file.text);
    if (!read.ok) throw new Error(read.reason);
    b.held.set("house_sync", read.live);
    await b.sync.track("house_sync", file.tip);
    a.edit("house_sync", wall("w2", level, 3000));
    await a.sync.flushAll();
    await new Promise((r) => setTimeout(r, 30));
    expect(walls(b.held.get("house_sync")!)).toEqual(["w1", "w2"]);
    expect(b.log.adopted.at(-1)).toEqual({ id: "house_sync", notice: null });
    // and it goes on from there: its next edit is accepted (its transactions are not named like the other window's)
    b.edit("house_sync", wall("w3", level, 6000));
    await b.sync.flushAll();
    expect(walls(b.held.get("house_sync")!)).toEqual(["w1", "w2", "w3"]);
    expect(b.log.status).not.toContainEqual(expect.objectContaining({ message: expect.anything() }));
    const kept = (await a.link.request("open", { id: "house_sync" }))!;
    expect(kept.seq).toBe(3);
  });

  it("does a window's work again on top of another's when it did not hear in time; the service keeps both", async () => {
    const { a, b, level } = await start({ b: { deaf: true } });
    a.edit("house_sync", wall("w1", level, 0));
    await a.sync.flushAll();
    // B opens the house here, then A goes on while B (deaf to events) does its own thing
    const file = (await b.link.request("open", { id: "house_sync" }))!;
    const { loadLiveText } = await import("./live-session");
    const read = loadLiveText(file.text);
    if (!read.ok) throw new Error(read.reason);
    b.held.set("house_sync", read.live);
    await b.sync.track("house_sync", file.tip);
    a.edit("house_sync", wall("from-a", level, 3000));
    await a.sync.flushAll();
    b.edit("house_sync", wall("from-b", level, 6000));
    await b.sync.flushAll();
    expect(walls(b.held.get("house_sync")!)).toEqual(["from-a", "from-b", "w1"]);
    expect(b.log.adopted.at(-1)?.notice).toBeNull();
    const kept = await a.link.request("open", { id: "house_sync" });
    const reread = loadLiveText(kept!.text);
    expect(reread.ok && walls(reread.live)).toEqual(["from-a", "from-b", "w1"]);
  });

  it("forgets a house another window deleted", async () => {
    const { a, b, level } = await start();
    a.edit("house_sync", wall("w1", level, 0));
    await a.sync.flushAll();
    const file = (await b.link.request("open", { id: "house_sync" }))!;
    const { loadLiveText } = await import("./live-session");
    const read = loadLiveText(file.text);
    if (!read.ok) throw new Error(read.reason);
    b.held.set("house_sync", read.live);
    await b.sync.track("house_sync", file.tip);
    a.sync.untrack("house_sync");
    await a.link.request("remove", { id: "house_sync" });
    await new Promise((r) => setTimeout(r, 30));
    expect(b.log.removed).toEqual(["house_sync"]);
    expect(b.sync.isTracked("house_sync")).toBe(false);
  });

  it("sends the old-format copy after the changes on a host that keeps one, and not on one that does not", async () => {
    const files = await start({ host: "desktop" });
    files.a.edit("house_sync", wall("w1", files.level, 0));
    await files.a.sync.flushAll();
    // (made with its copy: the first change needs no copy of its own)
    expect(files.storage.log).not.toContain("copy house_sync");
    files.a.edit("house_sync", wall("w2", files.level, 3000));
    await files.a.sync.flushAll();
    await new Promise((r) => setTimeout(r, 60));
    expect(files.storage.log).toContain("copy house_sync");

    const browser = await start({ host: "browser" });
    browser.a.edit("house_sync", wall("w1", browser.level, 0));
    await browser.a.sync.flushAll();
    await new Promise((r) => setTimeout(r, 60));
    expect(browser.storage.log).not.toContain("copy house_sync");
  });

  it("says plainly that the service is not keeping the house when it cannot, and sends it when it can", async () => {
    const { a, level, service } = await start();
    a.edit("house_sync", wall("w1", level, 0));
    await a.sync.flushAll();
    let broken = true;
    const link = a.link;
    const flaky: HouseLink = { ...link, host: () => link.host(), onEvent: (l) => link.onEvent(l), onStatus: (l) => link.onStatus(l), watch: (id) => link.watch(id), unwatch: (id) => link.unwatch(id), close: () => undefined, request: async (op, args) => { if (broken && op === "append") throw new Error("The disk is full."); return link.request(op, args); } };
    const held = a.held;
    const log = { status: [] as unknown[] };
    const sync = new HouseSync({ link: () => flaky, liveOf: (id) => held.get(id) ?? null, adopt: () => undefined, removed: () => undefined, status: (s) => log.status.push(s) });
    await sync.track("house_sync", (await link.request("open", { id: "house_sync" }))!.tip);
    held.set("house_sync", applyLive(held.get("house_sync")!, [wall("w2", level, 3000)], reduce, "Edit").live);
    await sync.flushAll();
    expect(log.status).toContainEqual({ message: "The disk is full." });
    broken = false;
    await sync.flushAll();
    expect(log.status.at(-1)).toBe("ok");
    const kept = (await link.request("open", { id: "house_sync" }))!;
    expect(kept.seq).toBe(2);
    void service;
  });
});
