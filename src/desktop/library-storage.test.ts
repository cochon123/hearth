/**
 * The house service on the library folder (the desktop app's and the daemon's keep): real files in a real folder, and a service that is started again on the same folder finds the houses where they were.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadLive, openOld, renameLive } from "@hearth/model/live";
import { loadHouse } from "@hearth/compiler/testing";
import { HouseService } from "@/service/house-service";
import { TurnRunner } from "@/service/turns";
import { completeTestTurn, runTestAction } from "@/service/turn-test-fixtures";
import { houseText } from "@/service/house-text";
import { createEmptyHouse } from "@/core/samples/empty";
import { LibraryStorage } from "./library-storage";
import { libraryRootFor } from "./library";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function folder(): Promise<string> {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), "hearth-library-storage-"));
  dirs.push(userData);
  return libraryRootFor(userData);
}

const text = (id = "house_files") => houseText({ id, createdAt: "2026-11-18T09:00:00.000Z" }, loadHouse("slice"));
const copy = (id = "house_files", name = "Files house") => ({ ...createEmptyHouse(), id, name });

describe("the library folder as the house service's storage", () => {
  it("keeps a house as a folder: its history, its old-format copy and its listing", async () => {
    const root = await folder();
    const storage = new LibraryStorage(root);
    const made = await storage.create("house_files", "Files house", text(), copy(), "scratch");
    expect(made.id).toBe("house_files");
    expect((await storage.list()).map((h) => h.name)).toEqual(["Files house"]);
    expect(await storage.readHistory("house_files")).toBe(text());
    const files = await fs.readdir(path.join(root, "house_files"));
    expect(files).toEqual(expect.arrayContaining(["house.history.json", "house.json", "meta.json"]));
    // no rolling snapshots any more: the history is the record of every version
    expect(files).not.toContain("snapshots");

    await storage.writeHistory("house_files", text(), { name: "Renamed", updatedAt: "2026-11-18T10:00:00.000Z", elementCount: 3 });
    expect((await storage.list())[0]!.name).toBe("Renamed");
    await storage.writeCopy("house_files", copy("house_files", "Renamed"));
    expect(JSON.parse(await fs.readFile(path.join(root, "house_files", "house.json"), "utf8")).name).toBe("Renamed");
  });

  it("removes a house: to the trash where there is one, deleted where there is not or it fails", async () => {
    const root = await folder();
    const trashed: string[] = [];
    const storage = new LibraryStorage(root, { trash: async (dir) => { trashed.push(dir); await fs.rm(dir, { recursive: true }); } });
    await storage.create("house_a", "A", text("house_a"), copy("house_a", "A"), "scratch");
    await storage.remove("house_a");
    expect(trashed).toEqual([path.join(root, "house_a")]);
    expect(await storage.list()).toEqual([]);

    const failing = new LibraryStorage(root, { trash: async () => { throw new Error("no trash"); } });
    await failing.create("house_b", "B", text("house_b"), copy("house_b", "B"), "scratch");
    await failing.remove("house_b");
    expect(await failing.list()).toEqual([]);
  });

  it("waits for the library to be ready before it reads (the desktop app adopts legacy folders first)", async () => {
    const root = await folder();
    let ready = false;
    const storage = new LibraryStorage(root, { ready: async () => { await new Promise((r) => setTimeout(r, 30)); ready = true; } });
    await storage.list();
    expect(ready).toBe(true);
  });

  it("a service started again on the same folder finds the house, edit for edit", async () => {
    const root = await folder();
    const first = new HouseService({ storage: new LibraryStorage(root), host: "daemon", saveDelayMs: 0 });
    const w = first.connect(() => undefined);
    await w.request("create", { id: "house_files", name: "Files house", text: text(), copy: copy(), origin: "scratch" });
    const file = (await w.request("open", { id: "house_files" }))!;
    const loaded = loadLive(file.text);
    if (!loaded.ok) throw new Error(loaded.reason);
    const renamed = renameLive(loaded.live, "Kept across a restart", "2026-11-18T10:00:00.000Z");
    const reply = await w.request("append", { id: "house_files", base: file.tip, entries: renamed.history.entries.slice(loaded.live.history.entries.length) });
    expect(reply.ok).toBe(true);
    await first.flush();

    const second = new HouseService({ storage: new LibraryStorage(root), host: "daemon", saveDelayMs: 0 });
    const again = second.connect(() => undefined);
    expect((await again.request("list", {})).map((h) => h.name)).toEqual(["Kept across a restart"]);
    const reopened = (await again.request("open", { id: "house_files" }))!;
    expect(reopened.seq).toBe(file.seq + 1);
    // and it can be copied, with the copy a house of its own
    const dup = await again.request("duplicate", { id: "house_files", newId: "house_copy", name: "Kept copy" });
    expect(dup?.id).toBe("house_copy");
    expect((await again.request("list", {})).map((h) => h.id).sort()).toEqual(["house_copy", "house_files"]);
  });

  it("reopens a rebuilt house immediately after its design pass merges", async () => {
    const root = await folder();
    const id = "house_rebuilt", turn = "tu_rebuild";
    const blank = openOld(copy(id));
    if (!blank.ok) throw new Error(blank.reason);
    const first = new HouseService({ storage: new LibraryStorage(root), host: "desktop", turns: (host) => new TurnRunner(host), saveDelayMs: 60_000 });
    const w = first.connect(() => undefined);
    await w.request("create", { id, name: blank.live.model.name, text: houseText(blank.live.meta, blank.live.history), copy: blank.live.model, origin: "scratch" });
    expect(await w.request("turnOpen", { turn, id })).toMatchObject({ ok: true });
    const level = blank.live.model.levels[0]!.id;
    const raised = await runTestAction(first, { turn, tool: "house_update_level", args: { id: level, patch: { heightMm: 2900 } } });
    expect(raised.ok, raised.text).toBe(true);
    const wall = await runTestAction(first, { turn, tool: "architecture_add_wall", args: { id: "rebuilt-wall", levelId: level, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 } } });
    expect(wall.ok, wall.text).toBe(true);
    await completeTestTurn(first, turn);
    expect(await w.request("turnMerge", { turn })).toMatchObject({ ok: true });

    const restarted = new HouseService({ storage: new LibraryStorage(root), host: "desktop" }).connect(() => undefined);
    const saved = loadLive((await restarted.request("open", { id }))!.text);
    expect(saved.ok && saved.live.model.elements["rebuilt-wall"]).toBeDefined();
    expect(saved.ok && saved.live.model.levels[0]?.heightMm).toBe(2900);
  });
});
