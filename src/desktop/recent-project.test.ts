import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  parseRecentProjectsState,
  readRecentProjectPath,
  readRecentProjects,
  rememberRecentProject,
  writeRecentProjectPath,
  writeRecentProjects,
} from "./recent-project";

describe("native recent project metadata", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("rejects renderer-chosen relative or empty paths", () => {
    const abs = path.resolve(os.tmpdir(), "hearth-ok");
    expect(parseRecentProjectsState({ activePath: "projects/house" }).activePath).toBeNull();
    expect(parseRecentProjectsState({ activePath: "../etc" }).activePath).toBeNull();
    expect(parseRecentProjectsState({ activePath: "" }).activePath).toBeNull();
    expect(parseRecentProjectsState({ activePath: abs }).activePath).toBe(abs);
  });

  it("round-trips only an absolute native path", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-recent-"));
    dirs.push(dir);
    const project = path.join(dir, "native-house");
    writeRecentProjectPath(dir, project);
    expect(readRecentProjectPath(dir)).toBe(path.resolve(project));
    writeRecentProjectPath(dir, null);
    expect(readRecentProjectPath(dir)).toBeNull();
  });

  it("keeps a recents list and promotes the latest house", () => {
    const cabin = { name: "Cabin", path: path.resolve("/tmp/hearth-cabin") };
    const shop = { name: "Shop", path: path.resolve("/tmp/hearth-shop") };
    const next = rememberRecentProject(rememberRecentProject({ recents: [], activePath: null }, cabin), shop);
    expect(next.activePath).toBe(shop.path);
    expect(next.recents.map((row) => row.name)).toEqual(["Shop", "Cabin"]);
  });

  it("reads the legacy single-path file as one recent", () => {
    const abs = path.resolve("/tmp/hearth-legacy");
    const parsed = parseRecentProjectsState({ path: abs });
    expect(parsed.activePath).toBe(abs);
    expect(parsed.recents).toEqual([{ name: path.basename(abs), path: abs }]);
  });

  it("round-trips a recents list", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-recent-"));
    dirs.push(dir);
    const cabin = path.join(dir, "cabin");
    const shop = path.join(dir, "shop");
    writeRecentProjects(dir, {
      recents: [
        { name: "Shop", path: path.resolve(shop) },
        { name: "Cabin", path: path.resolve(cabin) },
      ],
      activePath: path.resolve(shop),
    });
    const loaded = readRecentProjects(dir);
    expect(loaded.activePath).toBe(path.resolve(shop));
    expect(loaded.recents.map((row) => row.name)).toEqual(["Shop", "Cabin"]);
  });
});
