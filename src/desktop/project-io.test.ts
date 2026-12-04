import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEmptyHouse } from "@/core/samples/empty";
import {
  MAX_HOUSE_BYTES,
  ProjectIoError,
  assertInsideRoot,
  atomicWriteFile,
  cleanupNewProjectDir,
  createProjectDir,
  deleteThreadLog,
  enqueueFileWrite,
  HOUSE_FILE_NAME,
  openProjectDir,
  readProjectDir,
  readThreadLog,
  saveThreadLog,
  flushQueuedWrites,
  listThreads,
  validateProjectName,
  writeProjectModel,
} from "./project-io";

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "hearth-project-"));
}

describe("validateProjectName", () => {
  it("accepts a normal name", () => {
    expect(validateProjectName("  Willow Street  ")).toBe("Willow Street");
  });

  it("rejects traversal and separators", () => {
    expect(() => validateProjectName("../etc")).toThrow(ProjectIoError);
    expect(() => validateProjectName("foo/bar")).toThrow(/separators/);
    expect(() => validateProjectName("foo\\bar")).toThrow(ProjectIoError);
    expect(() => validateProjectName("..")).toThrow(ProjectIoError);
    expect(() => validateProjectName(".hidden")).toThrow(ProjectIoError);
    expect(() => validateProjectName("con")).toThrow(/reserved/i);
  });

  it("rejects Windows-invalid characters, trailing dots, and reserved device names", () => {
    for (const name of ['a<b', 'a>b', 'a"b', "a|b", "a?b", "a*b", "foo.", "con", "PRN", "aux", "nul", "COM1", "lpt9", "nul.txt"]) {
      expect(() => validateProjectName(name), name).toThrow(ProjectIoError);
    }
    expect(() => validateProjectName("COM1")).toThrow(/reserved/i);
    expect(() => validateProjectName("foo.")).toThrow(/dot/);
    expect(() => validateProjectName("ok-name")).not.toThrow();
  });
});

describe("assertInsideRoot", () => {
  it("rejects paths that escape the root", () => {
    const root = path.resolve("/tmp/hearth-root");
    expect(() => assertInsideRoot(root, path.join(root, "..", "etc"))).toThrow(/escapes/);
    expect(assertInsideRoot(root, path.join(root, "house.hearth.json"))).toBe(
      path.join(root, "house.hearth.json"),
    );
  });
});

describe("project folder IO", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  it("creates a project once and refuses to overwrite", async () => {
    const parent = await tempDir();
    dirs.push(parent);
    const model = createEmptyHouse();
    model.name = "Shop";
    const picker = { pickDirectory: async () => parent };
    const created = await createProjectDir(picker, "small-shop", model);
    expect(created?.path).toBe(path.join(parent, "small-shop"));
    const disk = await readProjectDir(created!.path);
    expect(disk.model.name).toBe("Shop");
    await expect(createProjectDir(picker, "small-shop", model)).rejects.toThrow(/will not overwrite/);
    const listing = await fs.readdir(created!.path);
    expect(listing).toContain("house.hearth.json");
  });

  it("returns null when the native picker is cancelled", async () => {
    const model = createEmptyHouse();
    await expect(
      createProjectDir({ pickDirectory: async () => null }, "n", model),
    ).resolves.toBeNull();
    await expect(openProjectDir({ pickDirectory: async () => null })).resolves.toBeNull();
  });

  it("saves atomically and opens the folder", async () => {
    const parent = await tempDir();
    dirs.push(parent);
    const model = createEmptyHouse();
    const created = await createProjectDir({ pickDirectory: async () => parent }, "house-a", model);
    const next = { ...created!.model, name: "Renamed", updatedAt: new Date().toISOString() };
    await writeProjectModel(created!.path, next);
    const opened = await openProjectDir({ pickDirectory: async () => created!.path });
    expect(opened?.model.name).toBe("Renamed");
  });

  it("rejects an oversized payload", async () => {
    const parent = await tempDir();
    dirs.push(parent);
    const created = await createProjectDir(
      { pickDirectory: async () => parent },
      "big",
      createEmptyHouse(),
    );
    const huge = { ...created!.model, description: "x".repeat(MAX_HOUSE_BYTES + 10) };
    await expect(writeProjectModel(created!.path, huge)).rejects.toThrow(/exceeds/);
  });

  it("rejects invalid JSON models", async () => {
    const parent = await tempDir();
    dirs.push(parent);
    const dest = path.join(parent, "broken");
    await fs.mkdir(dest);
    await fs.writeFile(path.join(dest, "house.hearth.json"), "{not-json");
    await expect(readProjectDir(dest)).rejects.toThrow(/valid JSON/);
  });

  it("stats before allocating a huge house file", async () => {
    const parent = await tempDir();
    dirs.push(parent);
    const dest = path.join(parent, "huge");
    await fs.mkdir(dest);
    const house = path.join(dest, HOUSE_FILE_NAME);
    await fs.writeFile(house, "x");
    await fs.truncate(house, MAX_HOUSE_BYTES + 1);
    await expect(readProjectDir(dest)).rejects.toThrow(/exceeds/);
  });

  it("serializes writes to the same path and keeps unique temps cleaned up", async () => {
    const parent = await tempDir();
    dirs.push(parent);
    const file = path.join(parent, "house.hearth.json");
    await fs.writeFile(file, "first\n");
    const order: number[] = [];
    await Promise.all([
      enqueueFileWrite(file, async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        order.push(1);
        await fs.writeFile(file, "one\n");
      }),
      enqueueFileWrite(file, async () => {
        order.push(2);
        await fs.writeFile(file, "two\n");
      }),
    ]);
    expect(order).toEqual([1, 2]);
    expect(await fs.readFile(file, "utf8")).toBe("two\n");
    await atomicWriteFile(file, "three\n", { forceCopyReplace: true });
    expect(await fs.readFile(file, "utf8")).toBe("three\n");
    const leftover = (await fs.readdir(parent)).filter(
      (name) => name.includes(".tmp.") || name.includes(".bak."),
    );
    expect(leftover).toEqual([]);
  });

  it("does not delete the last good file when a write cannot even create a temp", async () => {
    const parent = await tempDir();
    dirs.push(parent);
    const file = path.join(parent, "house.hearth.json");
    await fs.writeFile(file, "keep-me\n");
    await fs.chmod(parent, 0o555);
    await expect(atomicWriteFile(file, "new-bytes\n")).rejects.toThrow();
    await fs.chmod(parent, 0o755);
    expect(await fs.readFile(file, "utf8")).toBe("keep-me\n");
    const leftover = (await fs.readdir(parent)).filter((name) => name.startsWith("."));
    expect(leftover).toEqual([]);
  });

  it("leaves unrelated files in place when create cleanup runs", async () => {
    const parent = await tempDir();
    dirs.push(parent);
    const dest = path.join(parent, "partial");
    await fs.mkdir(dest);
    await fs.writeFile(path.join(dest, HOUSE_FILE_NAME), "{}\n");
    await fs.writeFile(path.join(dest, "notes.txt"), "leave me");
    await cleanupNewProjectDir(dest);
    expect(await fs.readFile(path.join(dest, "notes.txt"), "utf8")).toBe("leave me");
    await expect(fs.stat(path.join(dest, HOUSE_FILE_NAME))).rejects.toThrow();
  });
});

describe("thread logs", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  async function project(): Promise<string> {
    const parent = await tempDir();
    dirs.push(parent);
    const created = await createProjectDir(
      { pickDirectory: async () => parent },
      "willow",
      createEmptyHouse(),
    );
    return created!.path;
  }

  it("appends JSONL, lists threads, and paginates by seq", async () => {
    const projectDir = await project();
    const threadId = "th_01ARZ3NDEKTSV4RRFFQ69G5FAV";
    await saveThreadLog(projectDir, threadId, [
      { seq: 1, event: { type: "thread.started" } },
      { seq: 2, event: { type: "turn.started" } },
      { seq: 3, event: { type: "turn.completed" } },
    ]);
    await saveThreadLog(projectDir, threadId, [{ seq: 4, event: { type: "thread.title" } }]);
    const listed = await listThreads(projectDir);
    expect(listed.map((row) => row.threadId)).toEqual([threadId]);
    expect(listed[0]?.bytes).toBeGreaterThan(0);
    const lastTwo = await readThreadLog(projectDir, threadId, { limit: 2 });
    expect(lastTwo).toEqual([
      { seq: 3, event: { type: "turn.completed" } },
      { seq: 4, event: { type: "thread.title" } },
    ]);
    const earlier = await readThreadLog(projectDir, threadId, { beforeSeq: 3, limit: 10 });
    expect(earlier).toEqual([
      { seq: 1, event: { type: "thread.started" } },
      { seq: 2, event: { type: "turn.started" } },
    ]);
    const disk = await fs.readFile(
      path.join(projectDir, ".hearth", "threads", `${threadId}.jsonl`),
      "utf8",
    );
    expect(disk.trim().split("\n")).toHaveLength(4);
  });

  it("deletes a thread log and reports missing files as false", async () => {
    const projectDir = await project();
    const threadId = "th_01ARZ3NDEKTSV4RRFFQ69G5FAV";
    await saveThreadLog(projectDir, threadId, [{ seq: 1, event: { type: "thread.started" } }]);
    expect(await listThreads(projectDir)).toHaveLength(1);
    expect(await deleteThreadLog(projectDir, threadId)).toBe(true);
    expect(await listThreads(projectDir)).toEqual([]);
    expect(await readThreadLog(projectDir, threadId)).toEqual([]);
    expect(await deleteThreadLog(projectDir, threadId)).toBe(false);
  });

  it("rejects traversal in thread ids and missing projects list as empty", async () => {
    const projectDir = await project();
    expect(await listThreads(projectDir)).toEqual([]);
    await expect(saveThreadLog(projectDir, "../escape", [{ seq: 1 }])).rejects.toThrow(ProjectIoError);
    await expect(saveThreadLog(projectDir, "th/evil", [{ seq: 1 }])).rejects.toThrow(ProjectIoError);
    expect(await listThreads(path.join(projectDir, "no-such"))).toEqual([]);
    expect(await readThreadLog(projectDir, "th_01ARZ3NDEKTSV4RRFFQ69G5FAV")).toEqual([]);
  });

  it("flushes queued thread writes", async () => {
    const projectDir = await project();
    const threadId = "th_01ARZ3NDEKTSV4RRFFQ69G5FAV";
    const pending = saveThreadLog(projectDir, threadId, [{ seq: 1, event: { type: "host.ready" } }]);
    await flushQueuedWrites();
    await pending;
    expect(await readThreadLog(projectDir, threadId)).toHaveLength(1);
  });
});
