import "@/editor/studio-ready.fixtures";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import { HouseClient, inProcessTransport } from "@/service/client";
import { HouseService } from "@/service/house-service";
import { HOUSE_MOVED, HOUSE_MOVING, type PreparedHouse, type MoveInbox } from "@/service/house-handoff";
import { MemoryStorage } from "@/service/storage";
import { memoryHouseLink } from "./house-link-memory";
import { ReconnectingLink, setHouseLink } from "./house-link";
import { moveBrowserHouses, moveNotice } from "./house-import";
import { adoptOld, loadLiveText, renameOnLive, saveLiveText, unsentEntries } from "./live-session";
import { PairedHouseLink } from "./paired-house-link";
import { HouseSync } from "./house-sync";
import { openStoredHouse, rememberHouse, rememberedHouseId } from "./houses";
import { houseSync, useEditorStore } from "./store";

const id = "house_maple";
const reader = (service: HouseService) => new HouseClient(inProcessTransport(service));

function setup() {
  const staged = new Map<string, PreparedHouse>();
  const inbox: MoveInbox = {
    read: async (key) => staged.get(key) ?? null,
    keep: async (move) => { staged.set(move.receipt.key, move); },
    forget: async (key) => { staged.delete(key); },
  };
  const daemon = new HouseService({ storage: new MemoryStorage(), host: "daemon", saveDelayMs: 0, moveInbox: inbox });
  const target = memoryHouseLink(daemon);
  const browser = new HouseService({
    storage: new MemoryStorage(), host: "browser", browserMoves: true, saveDelayMs: 0,
    confirmMove: (_daemon, receipt) => target.request("moveConfirm", receipt),
  });
  return { browser, daemon, target, moved: () => moveBrowserHouses(target, async () => reader(browser)) };
}

beforeEach(() => {
  vi.stubGlobal("indexedDB", { databases: async () => [{ name: "hearth-houses" }] });
});
afterEach(() => vi.unstubAllGlobals());

async function make(client: HouseClient, name = "Maple") {
  const adopted = adoptOld({ ...createEmptyHouse(), id, name });
  if (!adopted?.ok) throw new Error("The test house could not be opened.");
  const text = saveLiveText(adopted.live);
  await client.request("create", { id, name, text, copy: adopted.model, origin: "scratch" });
  return { id, name, text, copy: adopted.model, origin: "scratch" as const };
}

async function name(client: HouseClient, value: string) {
  const file = (await client.request("open", { id }))!;
  const read = loadLiveText(file.text);
  if (!read.ok) throw new Error(read.reason);
  const live = renameOnLive(read.live, value);
  return client.request("append", { id, base: file.tip, entries: unsentEntries(live, file.tip)! });
}

it("retains a read-only browser copy and turns away writes from an existing tab", async () => {
  const { browser, target, moved } = setup();
  const tab = reader(browser);
  await make(tab);
  expect(await moved()).toMatchObject({ moved: ["Maple"], failed: [] });
  expect(await name(tab, "Old tab keeps drawing")).toMatchObject({ ok: false, reason: "moved", message: HOUSE_MOVED });
  expect(await moved()).toBeNull();
  expect(await target.request("list", {})).toMatchObject([{ id, name: "Maple" }]);
});

it("extends a daemon copy that has an older tip with just the missing entries", async () => {
  const { browser, target, moved } = setup();
  const tab = reader(browser);
  await target.request("create", await make(tab));
  expect(await name(tab, "My latest name")).toMatchObject({ ok: true });
  const tip = (await tab.request("open", { id }))!.tip;
  const request = vi.spyOn(target, "request");
  await moved();
  expect(request.mock.calls).toContainEqual(["movePrepare", expect.objectContaining({ change: { type: "existing", base: expect.any(String), entries: [expect.any(Object)] } })]);
  expect(await target.request("open", { id })).toMatchObject({ tip });
});

it("preserves an already newer daemon and verifies that it contains the frozen tip", async () => {
  const { browser, daemon, target, moved } = setup();
  await target.request("create", await make(reader(browser)));
  expect(await name(reader(daemon), "Newer on the daemon")).toMatchObject({ ok: true });
  const tip = (await target.request("open", { id }))!.tip;
  expect(await moved()).toMatchObject({ moved: ["Maple"] });
  expect(await target.request("open", { id })).toMatchObject({ tip });
});

it("keeps diverged histories as separately named houses", async () => {
  const { browser, daemon, target, moved } = setup();
  const tab = reader(browser);
  await target.request("create", await make(tab));
  expect(await name(tab, "Maple East")).toMatchObject({ ok: true });
  expect(await name(reader(daemon), "Maple West")).toMatchObject({ ok: true });
  const report = await moved();
  expect(moveNotice(report)).toContain("Maple East (from this browser)");
  const houses = await target.request("list", {});
  expect(houses).toHaveLength(2);
  expect(houses).toEqual(expect.arrayContaining([expect.objectContaining({ id, name: "Maple West" }), expect.objectContaining({ name: "Maple East (from this browser)" })]));
});

it("a lost prepare reply leaves no published copy and lets the browser edit and retry", async () => {
  const { browser, target, moved } = setup();
  const tab = reader(browser);
  await make(tab);
  const request = target.request.bind(target);
  const fault = vi.spyOn(target, "request").mockImplementation(async (op, args) => {
    const reply = await request(op, args);
    if (op === "movePrepare") {
      expect(await name(tab, "During the move")).toMatchObject({ ok: false, reason: "moving", message: HOUSE_MOVING });
      throw new Error("Connection lost before the reply.");
    }
    return reply;
  });
  expect(moveNotice(await moved())).toContain("“Maple” could not finish moving");
  expect(await target.request("list", {})).toEqual([]);
  expect(await name(tab, "My latest name")).toMatchObject({ ok: true });
  fault.mockRestore();
  expect(await moved()).toMatchObject({ moved: ["My latest name"] });
  expect(await target.request("list", {})).toMatchObject([{ id, name: "My latest name" }]);
});

it("never retires a browser house without a matching prepared receipt at the daemon", async () => {
  const { browser } = setup();
  const tab = reader(browser);
  await make(tab);
  const key = crypto.randomUUID();
  const frozen = await tab.request("moveFreeze", { id, key });
  const receipt = { id, key, tip: frozen.tip };
  await expect(tab.request("moveRetire", { id, receipt })).rejects.toThrow("could not confirm");
  await tab.request("moveThaw", { id, key });
  expect(await name(tab, "Still editable")).toMatchObject({ ok: true });
});

it("resumes publishing after retirement without ever reopening the browser copy", async () => {
  const { browser, target, moved } = setup();
  const tab = reader(browser);
  await make(tab);
  const request = target.request.bind(target);
  const fault = vi.spyOn(target, "request").mockImplementation(async (op, args) => {
    if (op === "movePublish") throw new Error("The daemon went away.");
    return request(op, args);
  });
  expect(await moved()).toMatchObject({ failed: ["Maple"] });
  expect(await target.request("list", {})).toEqual([]);
  expect(await tab.request("open", { id })).toMatchObject({ move: { state: "moved", published: false } });
  expect(await name(tab, "Cannot reopen")).toMatchObject({ ok: false, reason: "moved" });
  fault.mockRestore();
  expect(await moved()).toMatchObject({ moved: ["Maple"] });
  expect(await tab.request("open", { id })).toMatchObject({ move: { state: "moved", published: true } });
  expect(await target.request("list", {})).toMatchObject([{ id, name: "Maple" }]);
});

it("offers an editable copy of the archived house with a distinct ID when the daemon is gone", async () => {
  const { browser, target, moved } = setup();
  const tab = reader(browser);
  await make(tab);
  await moved();
  vi.spyOn(target, "host").mockRejectedValue(new Error("Hearth on this computer is away."));
  const link = new PairedHouseLink(target, memoryHouseLink(browser), target);
  try {
    expect(await link.request("open", { id })).toMatchObject({ move: { state: "moved" } });
    const newId = "house_own_copy";
    expect(await link.request("duplicate", { id, newId, name: "Maple (from this browser)", fromBrowserArchive: true }))
      .toMatchObject({ id: newId, name: "Maple (from this browser)" });
    const file = (await link.request("open", { id: newId }))!;
    const read = loadLiveText(file.text);
    if (!read.ok) throw new Error(read.reason);
    const renamed = renameOnLive(read.live, "Edited copy");
    expect(await link.request("append", { id: newId, base: file.tip, entries: unsentEntries(renamed, file.tip)! })).toMatchObject({ ok: true });
    expect(await name(tab, "Cannot reopen")).toMatchObject({ ok: false, reason: "moved" });
  } finally {
    link.close();
  }
});

it("picks up the daemon after a browser tab started without it", async () => {
  const { browser, daemon } = setup();
  let available = false;
  const remote = new ReconnectingLink(async () => {
    if (!available) throw new Error("Hearth on this computer is away.");
    return inProcessTransport(daemon);
  });
  const link = new PairedHouseLink(memoryHouseLink(browser), memoryHouseLink(browser), remote);
  const move = vi.spyOn(link, "moveNow").mockResolvedValue(null);
  try {
    expect((await link.host()).host).toBe("browser");
    available = true;
    expect((await link.host()).host).toBe("daemon");
    expect(move).toHaveBeenCalledOnce();
  } finally {
    link.close();
  }
});

it("resends an open tab’s unsent edits after the house moves", async () => {
  const { browser, target } = setup();
  const tab = reader(browser);
  await make(tab);
  const local = memoryHouseLink(browser);
  const link = new PairedHouseLink(local, memoryHouseLink(browser), target);
  const file = (await link.request("open", { id }))!;
  const read = loadLiveText(file.text);
  if (!read.ok) throw new Error(read.reason);
  let live = read.live;
  const sync = new HouseSync({ link: () => link, liveOf: () => live, adopt: (_id, next) => { live = next; }, removed: () => {}, status: () => {} });
  await sync.track(id, file.tip);
  const request = target.request.bind(target);
  const fault = vi.spyOn(target, "request").mockImplementation(async (op, args) => {
    if (op === "movePrepare") {
      live = renameOnLive(live, "Changed in the open tab");
      await sync.flushAll();
      expect(sync.holdsUnsent(id)).toBe(true);
    }
    return request(op, args);
  });
  try {
    await moveBrowserHouses(target, async () => reader(browser), (houseId, move) => link.publishRoute(houseId, move));
    await vi.waitFor(async () => expect((await target.request("list", {}))[0]?.name).toBe("Changed in the open tab"));
  } finally {
    fault.mockRestore();
    sync.reset();
    link.close();
  }
});

it("watches the daemon original by its own ID after a divergent move", async () => {
  const { browser, daemon, target, moved } = setup();
  const local = reader(browser);
  const remote = reader(daemon);
  await target.request("create", await make(local));
  await name(local, "Browser draft");
  await name(remote, "Daemon original");
  await moved();
  const link = new PairedHouseLink(target, memoryHouseLink(browser), target);
  try {
    const original = await link.request("open", { id });
    expect(original?.tip).toBe((await target.request("open", { id }))?.tip);
    const events: string[] = [];
    link.onEvent((event) => { if (event.type === "entries") events.push(event.id); });
    await link.watch(id);
    await name(remote, "Another edit to the original");
    await vi.waitFor(() => expect(events).toContain(id));
    expect((await link.request("open", { id }))?.tip).toBe((await target.request("open", { id }))?.tip);
  } finally {
    link.close();
  }
});

it("remembers the browser fork as the open house so a reload opens that fork", async () => {
  const { browser, daemon, target } = setup();
  const local = reader(browser);
  await target.request("create", await make(local));
  await name(local, "Browser draft");
  await name(reader(daemon), "Daemon original");
  const browserLink = memoryHouseLink(browser);
  const link = new PairedHouseLink(browserLink, browserLink, target);
  const remembered = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => remembered.get(key) ?? null, setItem: (key: string, value: string) => remembered.set(key, value) });
  houseSync.reset();
  setHouseLink(link);
  try {
    const localHouse = (await openStoredHouse(id))!;
    useEditorStore.getState().loadModel(localHouse.model, localHouse);
    rememberHouse(id);
    await moveBrowserHouses(target, async () => reader(browser), (from, move) => link.publishRoute(from, move));
    const fork = (await target.request("list", {})).find((row) => row.id !== id)!;
    await vi.waitFor(() => expect(useEditorStore.getState().model.id).toBe(fork.id));
    expect(rememberedHouseId()).toBe(fork.id);
    const reload = new PairedHouseLink(target, memoryHouseLink(browser), target);
    try {
      const file = await reload.request("open", { id: rememberedHouseId()! });
      expect(file && loadLiveText(file.text)).toMatchObject({ ok: true, live: { model: { id: fork.id } } });
    } finally {
      reload.close();
    }
  } finally {
    houseSync.reset();
    setHouseLink(memoryHouseLink());
  }
});

it("keeps an edit pending through a daemon restart without making a worker copy", async () => {
  const { browser, daemon } = setup();
  await make(reader(daemon));
  let online = true;
  const daemonLink = new ReconnectingLink(async () => {
    if (!online) throw new Error("Hearth on this computer is away.");
    return inProcessTransport(daemon);
  });
  const link = new PairedHouseLink(daemonLink, memoryHouseLink(browser), daemonLink);
  const file = (await link.request("open", { id }))!;
  const read = loadLiveText(file.text);
  if (!read.ok) throw new Error(read.reason);
  let live = read.live;
  const status: Array<string | { message: string }> = [];
  const sync = new HouseSync({ link: () => link, liveOf: () => live, adopt: (_id, next) => { live = next; }, removed: () => {}, status: (next) => status.push(next) });
  await sync.track(id, file.tip);
  try {
    online = false;
    daemonLink.close();
    live = renameOnLive(live, "Edited during restart");
    await sync.flushAll();
    expect(sync.holdsUnsent(id)).toBe(true);
    expect(status.at(-1)).toMatchObject({ message: expect.any(String) });
    expect(await reader(browser).request("open", { id })).toBeNull();
    online = true;
    await sync.resync(id);
    expect(sync.holdsUnsent(id)).toBe(false);
    expect(await reader(daemon).request("list", {})).toMatchObject([{ id, name: "Edited during restart" }]);
  } finally {
    sync.reset();
    link.close();
  }
});

it("finishes the open house's move before sending its first AI turn to the daemon", async () => {
  const { browser, daemon } = setup();
  await make(reader(browser));
  let online = false;
  const target = new ReconnectingLink(async () => {
    if (!online) throw new Error("Hearth on this computer is away.");
    return inProcessTransport(daemon);
  });
  const link = new PairedHouseLink(memoryHouseLink(browser), memoryHouseLink(browser), target);
  const request = target.request.bind(target);
  const forwarded = vi.spyOn(target, "request").mockImplementation(async (op, args) => {
    if (op === "turnOpen") {
      expect(await request("open", { id })).not.toBeNull();
      return { ok: true, baseSeq: 0, baseRevision: "ready" } as never;
    }
    return request(op, args);
  });
  try {
    await link.request("open", { id });
    await link.watch(id);
    online = true;
    await expect(link.request("turnOpen", { id, turn: "tu_first" })).resolves.toMatchObject({ ok: true });
    expect(forwarded).toHaveBeenCalledWith("turnOpen", { id, turn: "tu_first" });
  } finally {
    link.close();
  }
});

it("retries a refused move while the daemon stays connected", async () => {
  const { browser, target } = setup();
  await make(reader(browser));
  const local = memoryHouseLink(browser);
  const link = new PairedHouseLink(target, local, target);
  const request = target.request.bind(target);
  let refuse = true;
  const fault = vi.spyOn(target, "request").mockImplementation(async (op, args) => {
    if (op === "movePrepare" && refuse) throw new Error("The house could not be moved.");
    return request(op, args);
  });
  try {
    expect(await link.moveNow()).toMatchObject({ failed: ["Maple"] });
    expect(await target.request("list", {})).toEqual([]);
    refuse = false;
    await vi.waitFor(async () => expect(await target.request("list", {})).toMatchObject([{ id, name: "Maple" }]), { timeout: 4_000 });
  } finally {
    fault.mockRestore();
    link.close();
  }
});

it("lists the retired browser house when a replacement daemon is empty", async () => {
  const { browser, moved } = setup();
  await make(reader(browser));
  await moved();
  const replacement = memoryHouseLink(new HouseService({ storage: new MemoryStorage(), host: "daemon" }));
  const link = new PairedHouseLink(replacement, memoryHouseLink(browser), replacement);
  try {
    const [row] = await link.request("list", {});
    expect(row).toMatchObject({ id, move: { state: "moved" } });
    expect(await link.request("open", { id: row!.id })).toMatchObject({ move: { state: "moved" } });
  } finally {
    link.close();
  }
});

it("shows a blocked browser update rather than reporting an empty library", async () => {
  const { IdbStorage } = await import("@/service/hosts/idb-storage");
  let finish!: () => void;
  const open = vi.fn(() => {
    const opening = {} as IDBOpenDBRequest;
    queueMicrotask(() => opening.onblocked?.(new Event("blocked") as IDBVersionChangeEvent));
    finish = () => {
      const getAll = () => {
        const result = [{ id, name: "Previously saved", updatedAtMs: 10, bytes: 10 }];
        const read = { result } as unknown as IDBRequest;
        queueMicrotask(() => read.onsuccess?.(new Event("success")));
        return read;
      };
      Object.assign(opening, { result: { transaction: () => ({ objectStore: () => ({ getAll }) }) } });
      opening.onsuccess?.(new Event("success"));
    };
    return opening;
  });
  const blocked = { open } as unknown as IDBFactory;
  const browser = memoryHouseLink(new HouseService({ storage: new IdbStorage("hearth-houses", blocked), host: "browser" }));
  const unavailable = () => new ReconnectingLink(async () => { throw new Error("Hearth on this computer is away."); });
  const link = new PairedHouseLink(unavailable(), browser, unavailable());
  try {
    await expect(link.request("list", {})).rejects.toThrow("Close other Hearth tabs to finish updating.");
    await expect(link.request("list", {})).rejects.toThrow("Close other Hearth tabs to finish updating.");
    finish();
    expect(await link.request("list", {})).toMatchObject([{ id, name: "Previously saved" }]);
    expect(open).toHaveBeenCalledOnce();
  } finally {
    link.close();
  }
});
