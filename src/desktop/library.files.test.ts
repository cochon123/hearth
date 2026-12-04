/**
 * The history file travels with its house on the desktop (stage 6 of docs/rebuild/step4-switch.md): import, share and backup, on real files in a real folder.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import type { HouseModel } from "@/core/model/types";
import { applyCommands, loadLive, openKept, openOld, revisionOf, saveLive, stacksOf, type Live } from "@hearth/model/live";
import {
  createLibraryEntry,
  historyToTravel,
  importPayloadToLibrary,
  libraryRootFor,
  readLibraryEntry,
  readLibraryHistory,
  saveLibraryHouse,
  writeLibraryHistory,
} from "./library";
import { serializeHouseCopy } from "./project-io";
import { parseLibraryImport } from "@/library/import";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;
const AT = "2026-01-01T00:00:00.000Z";

describe("the history file travels with its house (desktop library)", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
  });
  const library = async (): Promise<string> => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hearth-files-"));
    dirs.push(dir);
    return libraryRootFor(dir);
  };
  /** The name the sample house has (a library entry keeps the name the house comes with). */
  let NAME = "";
  const wall = (live: Live, id: string, y: number): Command => ({ type: "architecture.addWall", payload: { id, levelId: live.model.levels[0]!.id, a: { x: -9000, y }, b: { x: 0, y } } });

  /** A house in the library with a history of two edits, saved the way the studio saves: the history first, the house file after. */
  async function savedHouse(root: string): Promise<{ id: string; zero: Live; one: Live; two: Live }> {
    const made = await createLibraryEntry(root, "Maple", createSampleHouse(AT));
    NAME = made.model.name;
    const opened = openOld(made.model);
    if (!opened.ok) throw new Error(opened.reason);
    const zero = opened.live;
    const save = async (live: Live): Promise<void> => {
      await writeLibraryHistory(root, made.id, saveLive(live, { copyRev: revisionOf(live) }));
      await saveLibraryHouse(root, made.id, live.model);
    };
    const one = applyCommands(zero, [wall(zero, "kept-one", -30000)], reduce, { label: "Add a wall", at: AT }).live;
    await save(one);
    const two = applyCommands(one, [wall(one, "kept-two", -33000)], reduce, { label: "Add another wall", at: AT }).live;
    await save(two);
    return { id: made.id, zero, one, two };
  }
  const opens = async (root: string, id: string) => {
    const entry = (await readLibraryEntry(root, id))!;
    const text = await readLibraryHistory(root, id);
    return { entry, kept: text ? openKept(entry.model, text) : null };
  };

  it("import: a shared copy brings its history in for the new house, with every digest intact; the old format is all a reader of the old format sees", async () => {
    const root = await library();
    const { id, two } = await savedHouse(root);
    const entry = (await readLibraryEntry(root, id))!;
    const text = await historyToTravel(root, id, entry.model);
    expect(text).toBeDefined();
    const shared = serializeHouseCopy(entry.model, text);
    const json = JSON.parse(shared) as Record<string, unknown>;
    // a reader of the old format finds the house it always found
    expect(typeof json["hearthHistory"]).toBe("string");
    expect(parseLibraryImport(json)).toMatchObject({ ok: true, houses: [{ model: { id: entry.model.id, name: NAME } }] });
    const imported = await importPayloadToLibrary(root, json, "maple.hearth.json");
    const newId = imported.opened.id;
    expect(newId).not.toBe(id);
    const { kept } = await opens(root, newId);
    expect(kept).not.toBeNull();
    expect(kept!.live.meta.id).toBe(newId);
    expect(kept!.live.history.entries.map((e) => e.digest)).toEqual(two.history.entries.map((e) => e.digest));
    expect(stacksOf(kept!.live)).toMatchObject({ undo: 2, undoLabel: "Add another wall" });
  });

  it("import: a history that does not belong to the house it came with is dropped, and the house comes in the old way", async () => {
    const root = await library();
    const { id } = await savedHouse(root);
    const entry = (await readLibraryEntry(root, id))!;
    const text = (await readLibraryHistory(root, id))!;
    const edited = { ...entry.model, name: "Edited after it was shared" };
    const imported = await importPayloadToLibrary(root, { ...edited, hearthHistory: text }, "x.json");
    expect(await readLibraryHistory(root, imported.opened.id)).toBeNull();
    expect(imported.opened.model.name).toBe("Edited after it was shared");
    // text that is not a history at all
    const junk = await importPayloadToLibrary(root, { ...entry.model, hearthHistory: "junk" }, "y.json");
    expect(await readLibraryHistory(root, junk.opened.id)).toBeNull();
  });

  it("backup: every house is saved with its history, and bringing the backup in gives each house its history back", async () => {
    const root = await library();
    const a = await savedHouse(root);
    const plain = await createLibraryEntry(root, "No history", createSampleHouse(AT));
    const entries: { id: string; model: unknown; meta: unknown; history?: string }[] = [];
    for (const id of [a.id, plain.id]) {
      const e = (await readLibraryEntry(root, id))!;
      entries.push({ id, model: e.model, meta: e.meta, history: await historyToTravel(root, id, e.model) });
    }
    expect(entries[0]!.history).toBeDefined();
    expect(entries[1]!.history).toBeUndefined();
    const imported = await importPayloadToLibrary(root, JSON.parse(JSON.stringify({ v: 1, entries })), "backup.json");
    expect(imported.entries).toHaveLength(2);
    const withHistory = imported.entries[0]!;
    const { kept } = await opens(root, withHistory.id);
    expect(kept?.live.history.entries).toHaveLength(a.two.history.entries.length);
    const without = imported.entries[1]!;
    expect(await readLibraryHistory(root, without.id)).toBeNull();
  });

  it("share: the history of the revision the studio has open is shared when it is given (the file lags by the autosave delay), the file's otherwise, none for a house that has none", async () => {
    const root = await library();
    const { id, two } = await savedHouse(root);
    const entry = (await readLibraryEntry(root, id))!;
    const three = applyCommands(two, [wall(two, "kept-three", -36000)], reduce, { label: "Add a third wall", at: AT }).live;
    const given = await historyToTravel(root, id, three.model, saveLive(three));
    const read = given ? loadLive(given) : null;
    expect(read?.ok && read.live.history.entries.length).toBe(three.history.entries.length);
    // the file's, when none is given
    const fromFile = await historyToTravel(root, id, entry.model);
    expect(fromFile && loadLive(fromFile).ok).toBe(true);
    // a model the history does not derive gets none
    expect(await historyToTravel(root, id, { ...entry.model, name: "Other" } as HouseModel)).toBeUndefined();
    const plain = await createLibraryEntry(root, "Plain", createSampleHouse(AT));
    expect(await historyToTravel(root, plain.id, plain.model)).toBeUndefined();
    // and a copy with no history is the old file exactly
    expect(serializeHouseCopy(entry.model)).toBe(`${JSON.stringify(entry.model, null, 2)}\n`);
  });
});
