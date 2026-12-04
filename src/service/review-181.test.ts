/**
 * Regression tests from the review of #181 (house service 2a), for what the service and its storage promise: a failed write is told, two services on one store never overwrite each other, a
 * history that is there is never taken for none, and a copy is of the house as it stands.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadHouse } from "@hearth/compiler/testing";
import { loadLive, renameLive } from "@hearth/model/live";
import { createEmptyHouse } from "@/core/samples/empty";
import { LibraryStorage } from "@/desktop/library-storage";
import { MAX_HISTORY_BYTES, createLibraryEntry, libraryRootFor, readLibraryHistory } from "@/desktop/library";
import { HouseClient, inProcessTransport, messagePortTransport } from "./client";
import { HouseService } from "./house-service";
import { houseText, readHouseText, tipOf } from "./house-text";
import { IdbStorage } from "./hosts/idb-storage";
import { fakeIndexedDb } from "./hosts/idb-fake.test-support";
import type { HouseEvent } from "./protocol";
import { MemoryStorage } from "./storage";

const header = { id: "house_a", createdAt: "2026-11-18T09:00:00.000Z" };
const copyOf = (id = "house_a", name = "A") => ({ ...createEmptyHouse(), id, name });
const start = () => {
  const history = loadHouse("slice");
  return { history, text: houseText(header, history) };
};
function renamed(history: ReturnType<typeof start>["history"], name: string, at: string) {
  const loaded = loadLive(houseText(header, history));
  if (!loaded.ok) throw new Error(loaded.reason);
  const next = renameLive(loaded.live, name, at);
  return { history: next.history, entry: next.history.entries.at(-1)! };
}
const until = async (check: () => boolean | Promise<boolean>, ms = 2000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("Waited, and it did not come about.");
};

describe("a write that fails is told, not swallowed (finding 5)", () => {
  it("tells the windows that watch the house, refuses to say all is kept, and writes again by itself", async () => {
    const storage = new MemoryStorage();
    const svc = new HouseService({ storage, host: "browser", saveDelayMs: 0, retryMs: 20, onError: () => undefined });
    const { history, text } = start();
    const events: HouseEvent[] = [];
    const w = svc.connect((e) => events.push(e));
    await w.request("create", { id: "house_a", name: "A", text, copy: copyOf(), origin: "scratch" });
    await w.request("watch", { id: "house_a" });
    storage.failWrites = Object.assign(new Error("The quota was exceeded."), { name: "QuotaExceededError" });
    const first = renamed(history, "North", "2026-11-18T10:00:00.000Z");
    await w.request("append", { id: "house_a", base: tipOf(history), entries: [first.entry] });
    await until(() => events.some((e) => e.type === "unkept"));
    const said = events.find((e) => e.type === "unkept") as Extract<HouseEvent, { type: "unkept" }>;
    expect(said.message).toMatch(/no room/i);
    // the host stopping (or a backup) cannot go on as if it were all kept
    await expect(svc.flush()).rejects.toThrow(/no room/i);
    // the space comes back: it is written without anyone being asked to do anything
    storage.failWrites = null;
    await until(() => events.some((e) => e.type === "kept"));
    expect(readHouseText(storage.texts.get("house_a")!).ok && (readHouseText(storage.texts.get("house_a")!) as { history: { head: { name: string } } }).history.head.name).toBe("North");
    await expect(svc.flush()).resolves.toBeUndefined();
  });
});

describe("two services on one store never overwrite each other (finding 4)", () => {
  it("a write over a history that has gone on is refused inside the transaction, and the loser takes what is stored", async () => {
    const factory = fakeIndexedDb();
    const a = new HouseService({ storage: new IdbStorage("hearth-houses", factory), host: "browser", saveDelayMs: 0 });
    const b = new HouseService({ storage: new IdbStorage("hearth-houses", factory), host: "browser", saveDelayMs: 0, onError: () => undefined });
    const { history, text } = start();
    const wa = a.connect(() => undefined);
    const bEvents: HouseEvent[] = [];
    const wb = b.connect((e) => bEvents.push(e));
    await wa.request("create", { id: "house_a", name: "A", text, copy: copyOf(), origin: "scratch" });
    await wb.request("watch", { id: "house_a" });
    expect((await wb.request("open", { id: "house_a" }))!.seq).toBe(history.entries.length);
    const one = renamed(history, "From A", "2026-11-18T10:00:00.000Z");
    const two = renamed(history, "From B", "2026-11-18T10:00:01.000Z");
    // both services acknowledge their window's entry at the same moment; both then write
    const [ra, rb] = await Promise.all([
      wa.request("append", { id: "house_a", base: tipOf(history), entries: [one.entry] }),
      wb.request("append", { id: "house_a", base: tipOf(history), entries: [two.entry] }),
    ]);
    expect(ra.ok && rb.ok).toBe(true);
    await Promise.all([a.flush(), b.flush()]);
    const stored = readHouseText((await new IdbStorage("hearth-houses", factory).readHistory("house_a"))!);
    if (!stored.ok) throw new Error(stored.reason);
    // exactly one of the two histories is what is stored: never a mixture, and the other did not overwrite it
    expect(stored.history.entries).toHaveLength(history.entries.length + 1);
    const winner = stored.history.entries.at(-1)!.digest;
    expect([one.entry.digest, two.entry.digest]).toContain(winner);
    // the other service was told what it holds is not what is stored, and now holds what is stored
    const loser = winner === one.entry.digest ? b : a;
    const loserEvents = loser === b ? bEvents : [];
    if (loser === b) expect(loserEvents.some((e) => e.type === "resync")).toBe(true);
    const reread = await loser.connect(() => undefined).request("open", { id: "house_a" });
    expect(reread!.tip).toBe(winner);
  });

  it("a create over an id another service has just made is refused", async () => {
    const factory = fakeIndexedDb();
    const one = new IdbStorage("hearth-houses", factory);
    const two = new IdbStorage("hearth-houses", factory);
    const { text } = start();
    await one.create("house_a", "A", text, copyOf(), "scratch");
    await expect(two.create("house_a", "Other", text, copyOf(), "scratch")).rejects.toThrow(/already a house/i);
    expect((await one.list()).map((h) => h.name)).toEqual(["A"]);
  });
});

describe("a history that is there is never taken for none (finding 1)", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });
  const folder = async () => {
    const userData = await fs.mkdtemp(path.join(os.tmpdir(), "hearth-181-"));
    dirs.push(userData);
    return libraryRootFor(userData);
  };

  it("a history past the cap is an error, and the service says so instead of saying there is no such house", async () => {
    const root = await folder();
    const entry = await createLibraryEntry(root, "Big", createEmptyHouse(), "scratch", "house_big");
    const file = path.join(root, entry.id, "house.history.json");
    await fs.writeFile(file, "x");
    await fs.truncate(file, MAX_HISTORY_BYTES + 1);
    await expect(readLibraryHistory(root, entry.id)).rejects.toThrow(/grown past/i);
    const svc = new HouseService({ storage: new LibraryStorage(root), host: "desktop", saveDelayMs: 0 });
    await expect(svc.connect(() => undefined).request("open", { id: entry.id })).rejects.toThrow(/grown past/i);
    // nothing was made over it
    expect((await fs.stat(file)).size).toBe(MAX_HISTORY_BYTES + 1);
  });

  it("a house with no history is offered as its old-format copy, to be imported by the window; the service does not open it as nothing", async () => {
    const root = await folder();
    await createLibraryEntry(root, "Maple Court", { ...createEmptyHouse(), name: "Maple Court" }, "scratch", "house_old");
    const svc = new HouseService({ storage: new LibraryStorage(root), host: "desktop", saveDelayMs: 0 });
    const w = svc.connect(() => undefined);
    expect((await w.request("list", {})).map((h) => h.name)).toEqual(["Maple Court"]);
    expect(await w.request("open", { id: "house_old" })).toBeNull();
    expect((await w.request("legacy", { id: "house_old" }))?.name).toBe("Maple Court");
    // giving it a history is allowed once; the copy beside it is left exactly as it was
    const before = await fs.readFile(path.join(root, "house_old", "house.json"), "utf8");
    const history = loadHouse("slice");
    const adopted = await w.request("adopt", { id: "house_old", text: houseText({ id: "house_old", createdAt: "2026-11-18T09:00:00.000Z" }, history) });
    expect(adopted.tip).toBe(tipOf(history));
    expect(await fs.readFile(path.join(root, "house_old", "house.json"), "utf8")).toBe(before);
    expect(await w.request("legacy", { id: "house_old" })).toBeNull();
    await expect(w.request("adopt", { id: "house_old", text: adopted.text })).rejects.toThrow(/already has a history/i);
  });

  it("a house made on an id a folder already has leaves that folder as it was (its conversations included)", async () => {
    const root = await folder();
    await createLibraryEntry(root, "First", { ...createEmptyHouse(), name: "First" }, "scratch", "house_x");
    await fs.mkdir(path.join(root, "house_x", "threads"), { recursive: true });
    await fs.writeFile(path.join(root, "house_x", "threads", "t.json"), "{}");
    await expect(createLibraryEntry(root, "Second", createEmptyHouse(), "scratch", "house_x")).rejects.toThrow(/already a house/i);
    expect(await fs.readFile(path.join(root, "house_x", "threads", "t.json"), "utf8")).toBe("{}");
    expect(JSON.parse(await fs.readFile(path.join(root, "house_x", "meta.json"), "utf8")).name).toBe("First");
  });
});

describe("a copy is of the house as it stands (P3)", () => {
  it("refuses a copy made at a place the history has gone past", async () => {
    const storage = new MemoryStorage();
    const svc = new HouseService({ storage, host: "desktop", saveDelayMs: 0 });
    const { history, text } = start();
    const w = svc.connect(() => undefined);
    await w.request("create", { id: "house_a", name: "A", text, copy: copyOf(), origin: "scratch" });
    const next = renamed(history, "North", "2026-11-18T10:00:00.000Z");
    await w.request("append", { id: "house_a", base: tipOf(history), entries: [next.entry] });
    await expect(w.request("copy", { id: "house_a", rev: tipOf(history), model: copyOf("house_a", "stale") })).rejects.toThrow();
    expect(storage.log.filter((l) => l.startsWith("copy"))).toEqual([]);
    await expect(w.request("copy", { id: "house_a", rev: next.entry.digest, model: copyOf("house_a", "North") })).resolves.toBe(true);
  });
});

describe("houses nobody has open are let go (P3)", () => {
  it("does not hold every house it ever opened", async () => {
    const storage = new MemoryStorage();
    const svc = new HouseService({ storage, host: "browser", saveDelayMs: 0 });
    const w = svc.connect(() => undefined);
    for (let i = 0; i < 20; i++) {
      const id = `house_${i}`;
      await w.request("create", { id, name: id, text: houseText({ id, createdAt: header.createdAt }, loadHouse("slice")), copy: copyOf(id), origin: "scratch" });
      await w.request("open", { id });
    }
    expect((svc as unknown as { houses: Map<string, unknown> }).houses.size).toBeLessThanOrEqual(8);
    // and one that was let go is read again from the store
    expect((await w.request("open", { id: "house_0" }))?.seq).toBe(loadHouse("slice").entries.length);
  });
});

describe("a worker that dies is heard of (P3)", () => {
  it("closes the transport, so requests are refused instead of waiting for ever", async () => {
    const worker = new EventTarget();
    const port = { postMessage: () => undefined, start: () => undefined, close: () => undefined, onmessage: null as ((e: MessageEvent) => void) | null };
    const client = new HouseClient(messagePortTransport(port, worker));
    const pending = client.hello();
    worker.dispatchEvent(new Event("error"));
    await expect(pending).rejects.toThrow(/went away/i);
    await expect(client.hello()).rejects.toThrow(/not reachable/i);
  });
});

void inProcessTransport;
