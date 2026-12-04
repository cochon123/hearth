/**
 * "Back up houses" and "Bring back houses" in the desktop app, through the two handlers the Platform's `files.backUp()` and `houses.bringIn()` call, with Electron's dialogs stood in for
 * (docs/rebuild/step6-layouts.md, 2.2, the house contract): every house of the backup comes back with its history, and the app says how many.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import type { HouseModel } from "@/core/model/types";
import { applyCommands, openKept, openOld, revisionOf, saveLive } from "@hearth/model/live";
import { HEARTH_IPC } from "../src/desktop/ipc";
import { createLibraryEntry, listLibrary, readLibraryEntry, readLibraryHistory, saveLibraryHouse, writeLibraryHistory } from "../src/desktop/library";
import { ProjectSession } from "../src/desktop/project-session";
import { registerHouseIpc, type HouseIpcContext } from "./ipc-houses";
import { HouseLibrary } from "./house-library";

const { handle, showSaveDialog, showOpenDialog } = vi.hoisted(() => ({ handle: vi.fn(), showSaveDialog: vi.fn(), showOpenDialog: vi.fn() }));
vi.mock("electron", () => ({
  app: { getPath: () => "/downloads" }, BrowserWindow: class {},
  dialog: { showSaveDialog, showOpenDialog }, ipcMain: { handle }, shell: {},
}));

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;
const AT = "2026-01-01T00:00:00.000Z";
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

/** The app's house handlers over a library in a folder of its own. */
function app() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-backup-"));
  dirs.push(userData);
  const session = new ProjectSession();
  const library = new HouseLibrary({ userData: () => userData, session });
  const win = { isDestroyed: () => false } as ReturnType<HouseIpcContext["window"]>;
  registerHouseIpc({ library, session, window: () => win, assertSender: vi.fn(), houses: () => undefined });
  const handler = (channel: string) => handle.mock.calls.findLast(([name]) => name === channel)![1] as (event: object, payload?: unknown) => Promise<unknown>;
  return { userData, root: library.root(), backUp: handler(HEARTH_IPC.backupLibrary), bringIn: handler(HEARTH_IPC.importFile) };
}

/** A house in the library with a history of `edits` walls, saved the way the studio saves it: the history first, the house file after. */
async function savedHouse(root: string, name: string, edits: number): Promise<{ id: string; entries: number }> {
  const made = await createLibraryEntry(root, name, { ...createSampleHouse(AT), name });
  const opened = openOld(made.model);
  if (!opened.ok) throw new Error(opened.reason);
  let live = opened.live;
  for (let i = 0; i < edits; i += 1) {
    const command: Command = { type: "architecture.addWall", payload: { id: `${name}-wall-${i}`, levelId: live.model.levels[0]!.id, a: { x: -9000, y: -30000 - i * 3000 }, b: { x: 0, y: -30000 - i * 3000 } } };
    live = applyCommands(live, [command], reduce, { label: "Add a wall", at: AT }).live;
    await writeLibraryHistory(root, made.id, saveLive(live, { copyRev: revisionOf(live) }));
    await saveLibraryHouse(root, made.id, live.model);
  }
  return { id: made.id, entries: live.history.entries.length };
}

describe("back up houses, and bring them back, in the desktop app", () => {
  it("a backup the app saved comes back whole: every house, each with its history, and the count", async () => {
    const before = app();
    const houses = [await savedHouse(before.root, "Maple", 1), await savedHouse(before.root, "Cedar", 2)];
    const file = path.join(before.userData, "hearth-backup.json");
    showSaveDialog.mockResolvedValue({ canceled: false, filePath: file });
    await expect(before.backUp({})).resolves.toBe(file);

    // another computer, or the same one after a fresh start: an empty library
    const after = app();
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] });
    const brought = (await after.bringIn({})) as { importedCount: number; name: string };
    expect(brought.importedCount).toBe(2);
    const listed = await listLibrary(after.root);
    expect(listed.map((row) => row.name).sort()).toEqual(["Cedar", "Maple"]);
    for (const row of listed) {
      const entry = (await readLibraryEntry(after.root, row.id))!;
      const text = await readLibraryHistory(after.root, row.id);
      const kept = text ? openKept(entry.model, text) : null;
      expect(kept?.live.history.entries).toHaveLength(houses[row.name === "Maple" ? 0 : 1]!.entries);
    }
  });

  it("a person who closes either dialog changes nothing", async () => {
    const { backUp, bringIn, root } = app();
    showSaveDialog.mockResolvedValue({ canceled: true });
    showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    await expect(backUp({})).resolves.toBeNull();
    await expect(bringIn({})).resolves.toBeNull();
    expect(await listLibrary(root)).toEqual([]);
  });
});
