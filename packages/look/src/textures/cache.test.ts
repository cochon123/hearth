import { afterEach, describe, expect, it, vi } from "vitest";
import type { GeneratedTexture } from "./generators";

const db = vi.hoisted(() => ({ rows: new Map<string, unknown>(), blocked: false, reads: [] as string[], scans: 0, pixelWrites: 0, failNextSet: false }));
vi.mock("idb-keyval", () => ({
  createStore: () => () => undefined,
  get: async (key: string) => {
    if (db.blocked) throw new Error("blocked");
    db.reads.push(key);
    return structuredClone(db.rows.get(key));
  },
  keys: async () => { db.scans++; return [...db.rows.keys()]; },
  delMany: async (keys: string[]) => { keys.forEach((key) => db.rows.delete(key)); },
  setMany: async (rows: [string, unknown][]) => {
    if (db.blocked || db.failNextSet) { db.failNextSet = false; throw new Error("quota"); }
    for (const [key, data] of rows) { if (!key.startsWith("__")) db.pixelWrites++; db.rows.set(key, structuredClone(data)); }
  },
}));
import { readTextureCache, textureCacheKey, writeTextureCache } from "./cache";
import { generateTexture } from "./generators";

const INDEX = "__texture_index_v1__";
const indexRows = () => (db.rows.get(INDEX) as { rows: { key: string; bytes: number; touched: number }[] }).rows;
afterEach(() => { db.rows.clear(); db.reads = []; db.scans = 0; db.blocked = false; db.pixelWrites = 0; db.failNextSet = false; vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("persistent texture cache", () => {
  it("reads the versioned entry and ignores malformed data", async () => {
    vi.stubGlobal("indexedDB", {});
    const data = generateTexture("paint-matte", 8);
    await writeTextureCache(data);
    const loaded = await readTextureCache("paint-matte", 8);
    expect(loaded).toEqual(data);
    await writeTextureCache(loaded!);
    db.rows.set(textureCacheKey("wood-oak", 8), { data: { size: 8 }, bytes: 0, touched: 0 });
    expect(await readTextureCache("wood-oak", 8)).toBeUndefined();
  });

  it("evicts oldest indexed entries beneath 120 MiB without reading pixels", async () => {
    vi.stubGlobal("indexedDB", {});
    const data = generateTexture("paint-matte", 8);
    db.rows.set("old:1024:1", { data, bytes: 80 * 1024 * 1024, touched: 1 });
    db.rows.set("new:1024:1", { data, bytes: 40 * 1024 * 1024, touched: 2 });
    db.rows.set(INDEX, [
      { key: "old:1024:1", bytes: 80 * 1024 * 1024, touched: 1 },
      { key: "new:1024:1", bytes: 40 * 1024 * 1024, touched: 2 },
    ]);
    await writeTextureCache(data);
    expect(db.rows.has("old:1024:1")).toBe(false);
    expect(db.rows.has("new:1024:1")).toBe(true);
    expect(db.reads).toEqual([INDEX]);
    expect(db.scans).toBe(1);
  });

  it("indexes an existing installation using keys alone, preserving its maps", async () => {
    vi.stubGlobal("indexedDB", {});
    for (let i = 0; i < 10; i++) db.rows.set(`old-${i}:1024:1`, { data: "not read" });
    await writeTextureCache(generateTexture("paint-matte", 8));
    expect(db.rows.has("old-0:1024:1")).toBe(false);
    expect(db.rows.has("old-1:1024:1")).toBe(true);
    expect(db.scans).toBe(1);
    await writeTextureCache(generateTexture("wood-oak", 8));
    expect(db.scans).toBe(2);
    expect(db.reads.every((key) => key === INDEX)).toBe(true);
    expect(indexRows().reduce((sum, row) => sum + row.bytes, 0)).toBeLessThanOrEqual(120 * 1024 * 1024);
  });

  it("serializes concurrent writes and atomically pairs pixels with metadata", async () => {
    vi.stubGlobal("indexedDB", {});
    await Promise.all([writeTextureCache(generateTexture("paint-matte", 8)), writeTextureCache(generateTexture("wood-oak", 8))]);
    const index = indexRows();
    expect(index).toHaveLength(2);
    expect(index.every((row) => db.rows.has(row.key))).toBe(true);
  });

  it("does not rewrite shared or disk-cached bytes, but retries a failed save", async () => {
    vi.stubGlobal("indexedDB", {});
    const data = generateTexture("paint-matte", 8);
    db.blocked = true;
    await writeTextureCache(data);
    db.blocked = false;
    await Promise.all([writeTextureCache(data), writeTextureCache(data)]);
    expect(db.rows.has(textureCacheKey("paint-matte", 8))).toBe(true);
    expect(db.pixelWrites).toBe(1);
    await writeTextureCache(data);
    expect(db.pixelWrites).toBe(1);
    const disk = await readTextureCache("paint-matte", 8);
    await writeTextureCache(disk!);
    expect(db.pixelWrites).toBe(1);
  });

  it("recovers a damaged index without fetching pixels", async () => {
    vi.stubGlobal("indexedDB", {});
    db.rows.set(INDEX, [null]);
    db.rows.set("old:1024:1", { data: "not read" });
    await writeTextureCache(generateTexture("paint-matte", 8));
    expect(db.scans).toBe(1);
    expect(db.reads).toEqual([INDEX]);
    expect(indexRows()).toHaveLength(2);
  });

  it("recovers after an unavailable cross-tab lock", async () => {
    vi.stubGlobal("indexedDB", {});
    const request = vi.fn().mockRejectedValueOnce(new Error("lock unavailable"));
    vi.stubGlobal("navigator", { locks: { request } });
    const data = generateTexture("paint-matte", 8);
    await expect(writeTextureCache(data)).resolves.toBeUndefined();
    expect(db.rows.has(textureCacheKey("paint-matte", 8))).toBe(true);
  });

  it("refreshes disk-hit recency without copying pixels, protecting hot looks from eviction", async () => {
    vi.stubGlobal("indexedDB", {});
    vi.spyOn(Date, "now").mockReturnValue(1000);
    const hot = generateTexture("paint-matte", 1024);
    const hotKey = textureCacheKey(hot.look, hot.size);
    const rows = Array.from({ length: 10 }, (_, i) => ({ key: i === 0 ? hotKey : `old-${i}:1024:6`, bytes: 12 * 1024 * 1024, touched: i }));
    for (const row of rows) db.rows.set(row.key, { data: row.key === hotKey ? hot : "never read", touched: row.touched, bytes: row.bytes });
    db.rows.set(INDEX, rows);
    const loaded = await readTextureCache("paint-matte", 1024);
    await writeTextureCache(loaded!);
    expect(db.pixelWrites).toBe(0);
    expect(indexRows().find((row) => row.key === hotKey)?.touched).toBe(1000);
    await writeTextureCache(generateTexture("wood-oak", 8));
    expect(db.rows.has(hotKey)).toBe(true);
    expect(db.rows.has("old-1:1024:6")).toBe(false);
  });

  it("reconciles missing and orphaned rows after other tabs or older builds change storage", async () => {
    vi.stubGlobal("indexedDB", {});
    db.rows.set(INDEX, [{ key: "missing:1024:6", bytes: 80 * 1024 * 1024, touched: 1 }]);
    for (let i = 0; i < 10; i++) db.rows.set(`orphan-${i}:1024:6`, { data: "never read" });
    await writeTextureCache(generateTexture("paint-matte", 8));
    expect(indexRows().some((row) => row.key === "missing:1024:6")).toBe(false);
    expect(indexRows().every((row) => db.rows.has(row.key))).toBe(true);
    expect(db.rows.has("orphan-0:1024:6")).toBe(false);
    expect(db.reads).toEqual([INDEX]);
    expect(indexRows().reduce((sum, row) => sum + row.bytes, 0)).toBeLessThanOrEqual(120 * 1024 * 1024);
    expect(db.rows.get(INDEX)).toMatchObject({ bytes: 0, touched: 0 });
  });

  it("repairs metadata after eviction succeeds but the subsequent save hits quota", async () => {
    vi.stubGlobal("indexedDB", {});
    db.rows.set(INDEX, [{ key: "old:1024:6", bytes: 80 * 1024 * 1024, touched: 1 }, { key: "new:1024:6", bytes: 40 * 1024 * 1024, touched: 2 }]);
    db.rows.set("old:1024:6", {}); db.rows.set("new:1024:6", {});
    db.failNextSet = true;
    await writeTextureCache(generateTexture("paint-matte", 8));
    expect(db.rows.has("old:1024:6")).toBe(false);
    expect(db.rows.has(textureCacheKey("paint-matte", 8))).toBe(false);
    await writeTextureCache(generateTexture("wood-oak", 8));
    expect(indexRows().map((row) => row.key)).toEqual(["new:1024:6", textureCacheKey("wood-oak", 8)]);
  });

  it("treats blocked storage and invalid typed arrays as a cache miss", async () => {
    vi.stubGlobal("indexedDB", {}); db.blocked = true;
    await expect(writeTextureCache(generateTexture("paint-matte", 8))).resolves.toBeUndefined();
    expect(await readTextureCache("paint-matte", 8)).toBeUndefined();
    db.blocked = false;
    db.rows.set(textureCacheKey("paint-matte", 8), { data: { look: "paint-matte", size: 8 } as GeneratedTexture });
    expect(await readTextureCache("paint-matte", 8)).toBeUndefined();
  });
});
