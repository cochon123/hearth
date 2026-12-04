import { describe, expect, it } from "vitest";
import type { Entry, History } from "@hearth/model";
import { loadLive, renameLive } from "@hearth/model/live";
import { loadHouse } from "@hearth/compiler/testing";
import { HouseService } from "./house-service";
import { houseText, readHouseText, tipOf } from "./house-text";
import { MemoryStorage } from "./storage";
import type { HouseEvent } from "./protocol";

// A history the service can hold: the slice house, its header, and the old-format copy a files host keeps beside it (the service never reads the copy, so any house will do).
const copyOf = (id: string, name: string) => ({ id, name, elements: {}, levels: [] }) as never;

function startHouse(id = "house_a"): { history: History; text: string } {
  const history = loadHouse("slice");
  return { history, text: houseText({ id, createdAt: "2026-11-18T09:00:00.000Z" }, history) };
}

/** A rename is an entry of its own (the house's name is in no collection, so no operation holds it): made as the studio makes it. */
function rename(history: History, _id: string, name: string): { history: History; entry: Entry } {
  const loaded = loadLive(houseText({ id: "house_a", createdAt: "2026-11-18T09:00:00.000Z" }, history));
  if (!loaded.ok) throw new Error(loaded.reason);
  const renamed = renameLive(loaded.live, name, "2026-11-18T10:00:00.000Z");
  return { history: renamed.history, entry: renamed.history.entries.at(-1)! };
}

async function service(saveDelayMs = 0) {
  const storage = new MemoryStorage();
  const svc = new HouseService({ storage, host: "browser", saveDelayMs, now: () => "2026-11-18T11:00:00.000Z" });
  const { history, text } = startHouse();
  const a = svc.connect(() => undefined);
  await a.request("create", { id: "house_a", name: history.head.name, text, copy: copyOf("house_a", "x"), origin: "scratch" });
  return { storage, svc, history };
}

describe("the house service", () => {
  it("keeps a house, lists it, and gives it back as it was kept", async () => {
    const { storage, svc, history } = await service();
    const w = svc.connect(() => undefined);
    expect((await w.request("list", {})).map((h) => h.id)).toEqual(["house_a"]);
    const opened = (await w.request("open", { id: "house_a" }))!;
    expect(opened.tip).toBe(tipOf(history));
    expect(opened.seq).toBe(history.entries.length);
    const read = readHouseText(opened.text);
    expect(read.ok && read.history.head).toEqual(history.head);
    expect(await w.request("open", { id: "nope" })).toBeNull();
    expect(storage.texts.has("house_a")).toBe(true);
  });

  it("accepts the entries a window made, writes them, and tells the other windows (not the one that sent them)", async () => {
    const { storage, svc, history } = await service();
    const one: HouseEvent[] = [], two: HouseEvent[] = [];
    const w1 = svc.connect((e) => one.push(e)), w2 = svc.connect((e) => two.push(e));
    await w1.request("watch", { id: "house_a" });
    await w2.request("watch", { id: "house_a" });
    const first = rename(history, "r1", "North house");
    const reply = await w1.request("append", { id: "house_a", base: tipOf(history), entries: [first.entry] });
    expect(reply).toMatchObject({ ok: true, seq: history.entries.length + 1, tip: first.entry.digest });
    expect(one.filter((e) => e.type === "entries")).toEqual([]);
    expect(two.filter((e) => e.type === "entries")).toEqual([{ type: "entries", id: "house_a", entries: [first.entry], tip: first.entry.digest, seq: history.entries.length + 1 }]);
    await svc.flush();
    const kept = readHouseText(storage.texts.get("house_a")!);
    expect(kept.ok && kept.history.entries.map((e) => e.digest).at(-1)).toBe(first.entry.digest);
    expect(kept.ok && kept.history.entries).toHaveLength(history.entries.length + 1);
    expect(storage.metas.get("house_a")!.name).toBe("North house");
    // a window that opens now has the edit
    const opened = readHouseText((await w2.request("open", { id: "house_a" }))!.text);
    expect(opened.ok && opened.history.head.name).toBe("North house");
  });

  it("takes the same entries again without doing anything twice", async () => {
    const { svc, history } = await service();
    const w = svc.connect(() => undefined);
    const first = rename(history, "r1", "Once");
    const body = { id: "house_a", base: tipOf(history), entries: [first.entry] };
    await w.request("append", body);
    expect(await w.request("append", body)).toMatchObject({ ok: true, seq: history.entries.length + 1 });
    const kept = readHouseText((await w.request("open", { id: "house_a" }))!.text);
    expect(kept.ok && kept.history.entries).toHaveLength(history.entries.length + 1);
  });

  it("tells a window that is behind what it lacks, and refuses a chain that is not one", async () => {
    const { svc, history } = await service();
    const w1 = svc.connect(() => undefined), w2 = svc.connect(() => undefined);
    const mine = rename(history, "r1", "First window");
    const theirs = rename(history, "r2", "Second window");
    await w1.request("append", { id: "house_a", base: tipOf(history), entries: [mine.entry] });
    const behind = await w2.request("append", { id: "house_a", base: tipOf(history), entries: [theirs.entry] });
    expect(behind).toMatchObject({ ok: false, reason: "behind", seq: history.entries.length + 1 });
    if (!behind.ok && behind.reason === "behind") expect(behind.entries.map((e) => e.digest)).toEqual([mine.entry.digest]);
    expect(await w2.request("append", { id: "house_a", base: "sha256:not-a-place", entries: [theirs.entry] })).toMatchObject({ ok: false, reason: "unrelated" });
    const forged = { ...mine.entry, seq: history.entries.length + 5 } as Entry;
    expect(await w1.request("append", { id: "house_a", base: mine.entry.digest, entries: [forged] })).toMatchObject({ ok: false, reason: "invalid" });
    expect(await w1.request("append", { id: "nope", base: "x", entries: [mine.entry] })).toMatchObject({ ok: false, reason: "unknown-house" });
  });

  it("writes entries that arrive together as one write, and never two at once", async () => {
    const { storage, svc, history } = await service(20);
    const w = svc.connect(() => undefined);
    let h = history;
    for (let i = 1; i <= 5; i++) {
      const next = rename(h, `r${i}`, `Name ${i}`);
      await w.request("append", { id: "house_a", base: tipOf(h), entries: [next.entry] });
      h = next.history;
    }
    expect(storage.log.filter((l) => l.startsWith("history")).length).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(storage.log.filter((l) => l.startsWith("history")).length).toBe(1);
    const kept = readHouseText(storage.texts.get("house_a")!);
    expect(kept.ok && kept.history.entries).toHaveLength(history.entries.length + 5);
  });

  it("copies a house under a new id and name, keeping the whole history and adding the rename", async () => {
    const { storage, svc, history } = await service();
    const w = svc.connect(() => undefined);
    const first = rename(history, "r1", "Original");
    await w.request("append", { id: "house_a", base: tipOf(history), entries: [first.entry] });
    const made = await w.request("duplicate", { id: "house_a", newId: "house_b", name: "Original copy" });
    expect(made).toMatchObject({ id: "house_b", name: "Original copy" });
    const copy = readHouseText(storage.texts.get("house_b")!);
    expect(copy.ok && copy.header.id).toBe("house_b");
    expect(copy.ok && copy.history.head.name).toBe("Original copy");
    expect(copy.ok && copy.history.entries.length).toBe(history.entries.length + 2);
    expect(copy.ok && copy.history.entries[history.entries.length]!.digest).toBe(first.entry.digest);
    // the original is untouched
    const original = readHouseText((await w.request("open", { id: "house_a" }))!.text);
    expect(original.ok && original.history.head.name).toBe("Original");
    expect(await w.request("duplicate", { id: "nope", newId: "x", name: "x" })).toBeNull();
  });

  it("removes a house and tells the windows that watched it; a reload tells them to read it again", async () => {
    const { svc } = await service();
    const heard: HouseEvent[] = [];
    const w = svc.connect((e) => heard.push(e));
    await w.request("watch", { id: "house_a" });
    await svc.reloaded("house_a");
    expect(heard).toContainEqual({ type: "reset", id: "house_a" });
    await w.request("remove", { id: "house_a" });
    expect(heard).toContainEqual({ type: "removed", id: "house_a" });
    expect(await w.request("list", {})).toEqual([]);
    expect(await w.request("open", { id: "house_a" })).toBeNull();
  });

  it("keeps the old-format copy a window derived, and where it stands", async () => {
    const { storage, svc, history } = await service();
    const w = svc.connect(() => undefined);
    const first = rename(history, "r1", "Copied");
    await w.request("append", { id: "house_a", base: tipOf(history), entries: [first.entry] });
    await w.request("copy", { id: "house_a", rev: first.entry.digest, model: copyOf("house_a", "Copied") });
    await svc.flush();
    expect(storage.copies.get("house_a")).toMatchObject({ name: "Copied" });
    const kept = readHouseText(storage.texts.get("house_a")!);
    expect(kept.ok && kept.header.copyRev).toBe(first.entry.digest);
  });

  it("speaks in messages: a request gets its reply and events come as events; a window that left hears nothing", async () => {
    const { svc, history } = await service();
    const sent: unknown[] = [];
    const port = svc.attach((m) => sent.push(m));
    const other: HouseEvent[] = [];
    const w = svc.connect((e) => other.push(e));
    port.receive({ kind: "request", id: 1, op: "watch", args: { id: "house_a" } });
    await w.request("watch", { id: "house_a" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(sent).toContainEqual({ kind: "reply", id: 1, ok: true, value: true });
    const first = rename(history, "r1", "By message");
    await w.request("append", { id: "house_a", base: tipOf(history), entries: [first.entry] });
    expect(sent.some((m) => (m as { kind: string; event?: { type: string } }).kind === "event" && (m as { event: { type: string } }).event.type === "entries")).toBe(true);
    port.close();
    sent.length = 0;
    const second = rename(first.history, "r2", "After leaving");
    await w.request("append", { id: "house_a", base: first.entry.digest, entries: [second.entry] });
    expect(sent.filter((m) => (m as { event?: { type: string } }).event?.type === "entries")).toEqual([]);
    port.receive({ kind: "request", id: 2, op: "nope" as never, args: {} as never });
  });
});
