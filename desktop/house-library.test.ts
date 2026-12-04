// The desktop app's houses on disk: which paths and ids the studio may name, the recent list, the open house, the one-at-a-time lock on a folder, and the restore at start. No window and no Electron: the
// data folder is a folder of this test's own.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEmptyHouse } from "../packages/engine/src/core/samples/empty";
import { createLibraryEntry } from "../src/desktop/library";
import { ProjectSession } from "../src/desktop/project-session";
import { readRecentProjectPath, readRecentProjects, writeRecentProjectPath, writeRecentProjects } from "../src/desktop/recent-project";
import { houseFileForDir } from "../src/desktop/project-io";
import { fileSlug, HouseLibrary, toBridgeProject } from "./house-library";

describe("the desktop app's houses on disk", () => {
  let userData: string;
  let elsewhere: string;
  let session: ProjectSession;
  let library: HouseLibrary;

  beforeEach(() => {
    userData = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-house-library-"));
    elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-house-elsewhere-"));
    session = new ProjectSession();
    library = new HouseLibrary({ userData: () => userData, session });
  });
  afterEach(() => {
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(elsewhere, { recursive: true, force: true });
  });

  const entry = (name = "Willow") => createLibraryEntry(library.root(), name, { ...createEmptyHouse(), name });
  /** A folder of the person's own with a house in it, as the app wrote before it had a library. */
  const legacyFolder = (name = "Old house") => {
    const dir = fs.mkdtempSync(path.join(elsewhere, "legacy-"));
    fs.writeFileSync(houseFileForDir(dir), JSON.stringify({ ...createEmptyHouse(), name }));
    return dir;
  };

  describe("names", () => {
    it("makes a file name of a house's name, and never an empty one", () => {
      expect(fileSlug("  The Boat  Shed! ")).toBe("the-boat-shed");
      expect(fileSlug("???")).toBe("house");
    });

    it("hands the studio a house as an id, a name, a path and a model, and nothing else of the library's", () => {
      const model = createEmptyHouse();
      expect(toBridgeProject({ id: "a", name: "A", path: "/x/a", model, meta: { secret: 1 } } as never)).toEqual({ id: "a", name: "A", path: "/x/a", model });
    });
  });

  describe("which ids the studio may name", () => {
    it("allows a house in the library and the open one, and nothing that is not an id", async () => {
      const made = await entry();
      expect(library.idAllowed(made.id)).toBe(true);
      expect(library.idAllowed("no-such-house")).toBe(false);
      for (const bad of ["", "../escape", "a/b", ".hidden", "-lead", "x".repeat(81), "a b", "a\u0000b"]) expect(library.idAllowed(bad), JSON.stringify(bad)).toBe(false);
    });

    it("does not follow an id out of the library or down into a folder of it, though a house is there to be found", () => {
      fs.mkdirSync(path.join(userData, "escape"), { recursive: true });
      fs.writeFileSync(path.join(userData, "escape", "house.json"), "{}");
      fs.mkdirSync(path.join(library.root(), "a", "b"), { recursive: true });
      fs.writeFileSync(path.join(library.root(), "a", "b", "house.json"), "{}");
      expect(library.idAllowed("../escape")).toBe(false);
      expect(library.idAllowed("a/b")).toBe(false);
    });

    it("allows the id of the open house even where its folder is not in the library (it was trashed a moment ago)", async () => {
      const made = await entry();
      await session.replaceCurrent({ name: made.name, path: made.path, model: made.model });
      fs.rmSync(made.path, { recursive: true, force: true });
      expect(library.idAllowed(path.basename(made.path))).toBe(true);
    });
  });

  describe("which paths the studio may name", () => {
    it("allows a library entry, the open house, a recent house that still has its house in it", async () => {
      const made = await entry();
      expect(library.recentPathAllowed(made.path)).toBe(true);
      const folder = legacyFolder();
      expect(library.recentPathAllowed(folder), "a folder nobody has opened").toBe(false);
      await session.replaceCurrent({ name: "Old house", path: folder, model: createEmptyHouse() });
      expect(library.recentPathAllowed(folder), "the open house").toBe(true);
      await session.replaceCurrent(null);
      expect(library.recentPathAllowed(folder), "no longer open and never remembered").toBe(false);
      writeRecentProjects(userData, { recents: [{ name: "Old house", path: folder }], activePath: null } as never);
      expect(library.recentPathAllowed(folder), "remembered").toBe(true);
    });

    it("refuses a path that is known but has no house in it any more, and a path that climbs out of the library", async () => {
      const made = await entry();
      const folder = legacyFolder();
      writeRecentProjects(userData, { recents: [{ name: "Old house", path: folder }], activePath: null } as never);
      fs.rmSync(houseFileForDir(folder));
      expect(library.recentPathAllowed(folder)).toBe(false);
      expect(library.recentPathAllowed(path.join(made.path, "..", "..", ".."))).toBe(false);
      expect(library.recentPathAllowed(path.join(library.root(), "..", "outside"))).toBe(false);
      expect(library.recentPathAllowed(library.root()), "the library's own folder is not a house").toBe(false);
    });

    it("refuses a folder outside the library that looks like a library entry, if nobody named it", () => {
      const lookalike = path.join(elsewhere, "abc123");
      fs.mkdirSync(lookalike, { recursive: true });
      fs.writeFileSync(path.join(lookalike, "house.json"), "{}");
      fs.writeFileSync(houseFileForDir(lookalike), JSON.stringify(createEmptyHouse()));
      expect(library.recentPathAllowed(lookalike)).toBe(false);
      expect(() => library.resolveReadableRecentPath(lookalike)).toThrow("no longer available");
    });

    it("refuses a library folder that is not an id of a house, even inside the library", () => {
      const stray = path.join(library.root(), "not an id!");
      fs.mkdirSync(stray, { recursive: true });
      fs.writeFileSync(path.join(stray, "house.json"), "{}");
      expect(library.recentPathAllowed(stray)).toBe(false);
    });

    it("says in words that the house is gone, and for a read says nothing where it is known but empty", async () => {
      const made = await entry();
      expect(library.requireAllowedRecentPath(made.path)).toBe(path.resolve(made.path));
      expect(() => library.requireAllowedRecentPath(path.join(elsewhere, "never"))).toThrow("The house for this conversation is no longer available.");
      expect(() => library.resolveReadableRecentPath(path.join(elsewhere, "never"))).toThrow("no longer available");
      expect(library.resolveReadableRecentPath(made.path)).toBe(path.resolve(made.path));
      const folder = legacyFolder();
      writeRecentProjects(userData, { recents: [{ name: "Old house", path: folder }], activePath: null } as never);
      fs.rmSync(houseFileForDir(folder));
      expect(library.resolveReadableRecentPath(folder)).toBeNull();
    });
  });

  describe("the open house", () => {
    it("is asked for in words where there is none", async () => {
      expect(() => library.requireOpenProjectPath()).toThrow("No project is open.");
      const made = await entry();
      await session.replaceCurrent({ name: made.name, path: made.path, model: made.model });
      expect(library.requireOpenProjectPath()).toBe(made.path);
    });

    it("is remembered in the recent list when it is made the open one, once, with the others after it", async () => {
      const a = await entry("A");
      const b = await entry("B");
      await library.makeCurrent(a);
      await library.makeCurrent(b);
      await library.makeCurrent(a);
      const recents = readRecentProjects(userData).recents;
      expect(recents.map((row) => row.path)).toEqual([a.path, b.path]);
    });

    it("leaves the recent list as it is where no house is open", async () => {
      const a = await entry("A");
      await library.makeCurrent(a);
      const before = readRecentProjects(userData);
      await session.replaceCurrent(null);
      library.persistRecent();
      expect(readRecentProjects(userData)).toEqual(before);
    });
  });

  describe("one thing at a time on a house's folder", () => {
    it("runs what is asked of one folder in the order it was asked, and what is asked of two folders at once", async () => {
      const order: string[] = [];
      const gate = (name: string, ms: number) => library.withIoLock("/same", async () => { order.push(`${name}:start`); await new Promise((r) => setTimeout(r, ms)); order.push(`${name}:end`); });
      await Promise.all([gate("a", 30), gate("b", 1), gate("c", 1)]);
      expect(order).toEqual(["a:start", "a:end", "b:start", "b:end", "c:start", "c:end"]);
      const parallel: string[] = [];
      const other = (path_: string, name: string) => library.withIoLock(path_, async () => { parallel.push(`${name}:start`); await new Promise((r) => setTimeout(r, 20)); parallel.push(`${name}:end`); });
      await Promise.all([other("/one", "x"), other("/two", "y")]);
      expect(parallel.slice(0, 2).sort()).toEqual(["x:start", "y:start"]);
    });

    it("does not let one that fails stop the next, and gives the failure to the one that asked", async () => {
      const failing = library.withIoLock("/same", async () => { throw new Error("disk full"); });
      const next = library.withIoLock("/same", async () => "written");
      await expect(failing).rejects.toThrow("disk full");
      await expect(next).resolves.toBe("written");
    });

    it("forgets a folder it is done with, so that a long run does not keep every folder it ever saw", async () => {
      await library.withIoLock("/once", async () => undefined);
      expect((library as unknown as { ioTails: Map<string, unknown> }).ioTails.size).toBe(0);
    });
  });

  describe("coming back to the house the app was last on", () => {
    it("opens the library entry it was on, as it is on disk", async () => {
      const made = await entry("Willow");
      writeRecentProjectPath(userData, made.path);
      await library.restore();
      expect(session.current).toMatchObject({ name: "Willow", path: made.path });
    });

    it("opens the most recent house where it was on none, and nothing where the library is empty", async () => {
      await library.restore();
      expect(session.current).toBeNull();
      const made = await entry("Only");
      await library.restore();
      expect(session.current?.path).toBe(made.path);
    });

    it("adopts a legacy folder into the library and goes on there, never writing to the folder again", async () => {
      const folder = legacyFolder("Old house");
      const before = fs.readFileSync(houseFileForDir(folder), "utf8");
      writeRecentProjectPath(userData, folder);
      await library.restore();
      expect(session.current?.name).toBe("Old house");
      expect(path.resolve(session.current!.path).startsWith(path.resolve(library.root()) + path.sep)).toBe(true);
      expect(readRecentProjectPath(userData)).toBe(session.current!.path);
      expect(fs.readFileSync(houseFileForDir(folder), "utf8")).toBe(before);
    });

    it("forgets a house that can no longer be read, and opens none", async () => {
      writeRecentProjectPath(userData, path.join(elsewhere, "gone"));
      await library.restore();
      expect(session.current).toBeNull();
      expect(readRecentProjectPath(userData)).toBeNull();
    });
  });

  describe("copying in the folders of before the library", () => {
    it("copies each remembered folder in once, however often it is asked, and leaves the folder as it was", async () => {
      const folder = legacyFolder("Old house");
      const before = fs.readFileSync(houseFileForDir(folder), "utf8");
      writeRecentProjects(userData, { recents: [{ name: "Old house", path: folder }], activePath: null } as never);
      await Promise.all([library.migrateLegacyFoldersOnce(), library.migrateLegacyFoldersOnce()]);
      await library.migrateLegacyFoldersOnce();
      const entries = fs.readdirSync(library.root());
      expect(entries).toHaveLength(1);
      expect(fs.readFileSync(houseFileForDir(folder), "utf8")).toBe(before);
    });

    it("is never an error, whatever the recent list holds", async () => {
      writeRecentProjects(userData, { recents: [{ name: "Gone", path: path.join(elsewhere, "gone") }], activePath: path.join(elsewhere, "gone") } as never);
      await expect(library.migrateLegacyFoldersOnce()).resolves.toBeUndefined();
    });
  });
});
