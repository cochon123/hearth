/**
 * Regression test from the review of #181 (finding 1): a desktop house saved before houses had histories (a folder holding only `house.json`) is listed AND opens. It is imported once through the
 * importer and given a history from then on; its old file is left as it was. One the importer will not take is said so by name, and is never replaced by an empty house.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEmptyHouse } from "@/core/samples/empty";
import { LibraryStorage } from "@/desktop/library-storage";
import { createLibraryEntry, libraryRootFor } from "@/desktop/library";
import { HouseService } from "@/service/house-service";
import { setHouseLink } from "./house-link";
import { memoryHouseLink } from "./house-link-memory";
import { listHouses, openFailure, openStoredHouse, renameStoredHouse, duplicateStoredHouse } from "./houses";
import { loadLiveParts } from "./live-session";

const dirs: string[] = [];
afterEach(async () => {
  setHouseLink(null);
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});
beforeAll(async () => {
  await loadLiveParts();
});

async function library() {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), "hearth-legacy-"));
  dirs.push(userData);
  const root = libraryRootFor(userData);
  const service = new HouseService({ storage: new LibraryStorage(root), host: "desktop", saveDelayMs: 0 });
  setHouseLink(memoryHouseLink(service));
  return { root, service };
}

describe("a desktop house with no history", () => {
  it("opens through the importer, is given a history, and keeps its old file as it was", async () => {
    const { root, service } = await library();
    const entry = await createLibraryEntry(root, "Maple Court", { ...createEmptyHouse(), name: "Maple Court" }, "scratch", "house_old");
    const old = await fs.readFile(path.join(root, entry.id, "house.json"), "utf8");
    expect((await listHouses()).map((h) => h.name)).toEqual(["Maple Court"]);
    const live = await openStoredHouse("house_old");
    expect(live?.model.name).toBe("Maple Court");
    await service.flush();
    expect(await fs.readdir(path.join(root, entry.id))).toContain("house.history.json");
    expect(await fs.readFile(path.join(root, entry.id, "house.json"), "utf8")).toBe(old);
    // from then on it is a house like any other: opened again, renamed, copied
    expect((await openStoredHouse("house_old"))?.model.name).toBe("Maple Court");
    await renameStoredHouse("house_old", "Maple Court East");
    expect((await openStoredHouse("house_old"))?.model.name).toBe("Maple Court East");
    expect((await duplicateStoredHouse("house_old", "Maple Court copy")).model.name).toBe("Maple Court copy");
  });

  it("a house whose files cannot be read is named in plain words, stays listed, and nothing of it is changed", async () => {
    const { root } = await library();
    const entry = await createLibraryEntry(root, "Maple Court", { ...createEmptyHouse(), name: "Maple Court" }, "scratch", "house_bad");
    await fs.writeFile(path.join(root, entry.id, "house.json"), "{ not json");
    expect((await listHouses()).map((h) => h.name)).toEqual(["Maple Court"]);
    const failure = await openStoredHouse("house_bad").then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    // (the sentence is the thrown error's own: every way a house is opened, the switcher's included, says it by name)
    const said = (failure as Error).message;
    expect(said).toMatch(/^“Maple Court” could not be opened/);
    expect(said).toMatch(/still saved/);
    expect(openFailure("Maple Court", failure)).toBe(said);
    expect(await fs.readFile(path.join(root, entry.id, "house.json"), "utf8")).toBe("{ not json");
    expect(await fs.readdir(path.join(root, entry.id))).not.toContain("house.history.json");
  });
});
