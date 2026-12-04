import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEmptyHouse } from "@/core/samples/empty";
import {
  adoptFolderToLibrary,
  appendExportLog,
  createLibraryEntry,
  deleteLibraryEntry,
  importPayloadToLibrary,
  libraryRootFor,
  listLibrary,
  mapMigratedSources,
  migrateFolderToLibrary,
  readLibraryEntry,
  saveLibraryHouse,
} from "./library";
import { createProjectDir } from "./project-io";

async function tempRoot(): Promise<{ userData: string; library: string; dirs: string[] }> {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), "hearth-library-"));
  return { userData, library: libraryRootFor(userData), dirs: [userData] };
}

describe("house library", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  it("creates, lists, and deletes entries without a folder picker", async () => {
    const { userData, library } = await tempRoot();
    dirs.push(userData);
    const created = await createLibraryEntry(library, "Willow", createEmptyHouse());
    expect(created.id).toBe(created.model.id);
    expect(await listLibrary(library)).toHaveLength(1);
    await deleteLibraryEntry(library, created.id);
    expect(await listLibrary(library)).toHaveLength(0);
  });

  it("autosaves to house.json", async () => {
    const { userData, library } = await tempRoot();
    dirs.push(userData);
    const created = await createLibraryEntry(library, "Shop", createEmptyHouse());
    const saved = await saveLibraryHouse(library, created.id, { ...created.model, name: "Shop v2" });
    expect(saved.model.name).toBe("Shop v2");
    await appendExportLog(library, created.id, "hearth shop.json");
    const log = await fs.readFile(path.join(library, created.id, "exports.log"), "utf8");
    expect(log).toMatch(/hearth/);
  });

  it("import copies in and never mutates the source", async () => {
    const { userData, library } = await tempRoot();
    dirs.push(userData);
    const source = { ...createEmptyHouse(), name: "Original" };
    const before = JSON.stringify(source);
    const entry = await createLibraryEntry(library, source.name, source, "imported");
    expect(entry.meta.source?.kind).toBe("import");
    await saveLibraryHouse(library, entry.id, { ...entry.model, name: "Edited" });
    expect(JSON.stringify(source)).toBe(before);
    const reread = await readLibraryEntry(library, entry.id);
    expect(reread?.model.name).toBe("Edited");
  });

  it("migrates a legacy folder without deleting it", async () => {
    const { userData, library } = await tempRoot();
    dirs.push(userData);
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), "hearth-legacy-"));
    dirs.push(parent);
    const created = await createProjectDir(
      { pickDirectory: async () => parent },
      "old-house",
      { ...createEmptyHouse(), name: "Old" },
    );
    const migrated = await migrateFolderToLibrary(library, created!.path);
    expect(migrated?.meta.migratedFrom).toBe(path.resolve(created!.path));
    // Source folder untouched.
    await expect(fs.stat(path.join(created!.path, "house.hearth.json"))).resolves.toBeTruthy();
    expect((await readLibraryEntry(library, migrated!.id))?.model.name).toBe("Old");
  });

  it("adopts a legacy folder to the same copy on repeat opens", async () => {
    const { userData, library } = await tempRoot();
    dirs.push(userData);
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), "hearth-adopt-"));
    dirs.push(parent);
    const created = await createProjectDir(
      { pickDirectory: async () => parent },
      "cabin",
      { ...createEmptyHouse(), name: "Cabin" },
    );
    const first = await adoptFolderToLibrary(library, created!.path);
    const second = await adoptFolderToLibrary(library, created!.path);
    expect(first?.id).toBe(second?.id);
    expect(await listLibrary(library)).toHaveLength(1);
    expect(await mapMigratedSources(library)).toEqual(
      new Map([[path.resolve(created!.path), first!.id]]),
    );
  });

  it("restores every house from a backup payload", async () => {
    const { userData, library } = await tempRoot();
    dirs.push(userData);
    const a = { ...createEmptyHouse(), name: "Cabin" };
    const b = { ...createEmptyHouse(), name: "Shop" };
    const imported = await importPayloadToLibrary(library, {
      v: 1,
      entries: [
        { id: a.id, model: a, meta: { name: "Cabin" } },
        { id: b.id, model: b, meta: { name: "Shop" } },
      ],
    });
    expect(imported.entries).toHaveLength(2);
    expect(imported.opened.name).toBe("Cabin");
    expect((await listLibrary(library)).map((row) => row.name).sort()).toEqual(["Cabin", "Shop"]);
  });
});
