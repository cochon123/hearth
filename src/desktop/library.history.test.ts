/**
 * The history of a house on the desktop (stage 4 of docs/rebuild/step4-switch.md): kept beside `house.json` in the library, written whole and atomically, read back as it was, and never a way out
 * of the library folder.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEmptyHouse } from "@/core/samples/empty";
import { MAX_HISTORY_BYTES, createLibraryEntry, deleteLibraryEntry, libraryRootFor, readLibraryHistory, writeLibraryHistory } from "./library";

describe("a house's history in the desktop library", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });
  const root = async (): Promise<string> => {
    const userData = await fs.mkdtemp(path.join(os.tmpdir(), "hearth-history-"));
    dirs.push(userData);
    return libraryRootFor(userData);
  };

  it("is written beside house.json and read back exactly; a newer write replaces it; none yet reads as null", async () => {
    const library = await root();
    const entry = await createLibraryEntry(library, "A house", createEmptyHouse());
    expect(await readLibraryHistory(library, entry.id)).toBeNull();
    const text = `${JSON.stringify({ hearth: "studio-house", v: 1, id: entry.id })}\n{"format":"hearth.house"}`;
    await writeLibraryHistory(library, entry.id, text);
    expect(await readLibraryHistory(library, entry.id)).toBe(text);
    expect((await fs.readdir(path.join(library, entry.id))).sort()).toEqual(expect.arrayContaining(["house.history.json", "house.json", "meta.json"]));
    await writeLibraryHistory(library, entry.id, `${text} newer`);
    expect(await readLibraryHistory(library, entry.id)).toBe(`${text} newer`);
    // no temporary file is left behind
    expect((await fs.readdir(path.join(library, entry.id))).filter((f) => f.includes("tmp"))).toEqual([]);
  });

  it("is larger than a house file may be (a history grows with every edit), and there is a cap of its own", async () => {
    const library = await root();
    const entry = await createLibraryEntry(library, "Big", createEmptyHouse());
    const nine = "x".repeat(9 * 1024 * 1024);
    await writeLibraryHistory(library, entry.id, nine);
    expect((await readLibraryHistory(library, entry.id))?.length).toBe(nine.length);
    expect(MAX_HISTORY_BYTES).toBeGreaterThan(8 * 1024 * 1024);
  });

  it("is refused for a house that is not in the library, and for an id that would leave the library folder; reading either is null", async () => {
    const library = await root();
    await createLibraryEntry(library, "A house", createEmptyHouse());
    await expect(writeLibraryHistory(library, "house_nothere", "x")).rejects.toThrow();
    await expect(writeLibraryHistory(library, "../escape", "x")).rejects.toThrow();
    await expect(readLibraryHistory(library, "../escape")).rejects.toThrow();
    expect(await readLibraryHistory(library, "house_nothere")).toBeNull();
    expect((await fs.readdir(path.dirname(library))).filter((f) => f.includes("escape"))).toEqual([]);
  });

  it("goes with its house when the house is deleted", async () => {
    const library = await root();
    const entry = await createLibraryEntry(library, "Gone", createEmptyHouse());
    await writeLibraryHistory(library, entry.id, "kept");
    await deleteLibraryEntry(library, entry.id);
    expect(await readLibraryHistory(library, entry.id)).toBeNull();
  });
});
