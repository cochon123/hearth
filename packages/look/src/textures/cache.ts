import { createStore, delMany, get, keys, setMany } from "idb-keyval";
import type { LookId } from "../ids";
import { GENERATOR_VERSION, type GeneratedTexture } from "./generators";

const MAX_BYTES = 120 * 1024 * 1024;
interface CacheRow { data: GeneratedTexture; touched: number; bytes: number }
interface CacheMeta { key: string; touched: number; bytes: number }
// Zero-byte bookkeeping stays compatible with older builds that list all rows.
interface CacheIndex { rows: CacheMeta[]; bytes: 0; touched: 0 }
const INDEX_KEY = "__texture_index_v1__";
let store: ReturnType<typeof createStore> | undefined;
let writes: Promise<void> = Promise.resolve();
const persisted = new WeakSet<GeneratedTexture>();
const scheduled = new WeakMap<GeneratedTexture, Promise<void>>();
const cacheStore = () => store ??= createStore("hearth-explore-textures", "maps");

/** Versioned keys keep old recipes from leaking into current materials. */
export function textureCacheKey(look: LookId, size: number): string {
  return `${look}:${size}:${GENERATOR_VERSION}`;
}

/** Private browsing and unavailable storage must not prevent a walkthrough. */
export async function readTextureCache(look: LookId, size: number): Promise<GeneratedTexture | undefined> {
  if (typeof indexedDB === "undefined") return undefined;
  try {
    const row = await get<CacheRow>(textureCacheKey(look, size), cacheStore());
    const bytes = size * size * 4;
    if (
      row?.data.look !== look || row.data.size !== size ||
      !(row.data.albedo instanceof Uint8Array) || !(row.data.normal instanceof Uint8Array) || !(row.data.orm instanceof Uint8Array) ||
      row.data.albedo.length !== bytes || row.data.normal.length !== bytes || row.data.orm.length !== bytes ||
      !Number.isFinite(row.data.spanX) || !Number.isFinite(row.data.spanY) || row.data.spanX <= 0 || row.data.spanY <= 0
    ) return undefined;
    persisted.add(row.data);
    void writeTextureCache(row.data); // Refresh recency using metadata only.
    return row.data;
  } catch { return undefined; }
}

/** Reconcile names, not pixels: other tabs/older builds can change the store. */
async function cacheIndex(): Promise<CacheMeta[]> {
  const [saved, actual] = await Promise.all([
    get<CacheIndex | CacheMeta[]>(INDEX_KEY, cacheStore()),
    keys<string>(cacheStore()),
  ]);
  const rows = Array.isArray(saved) ? saved : saved?.rows;
  const known = new Map((Array.isArray(rows) ? rows : []).filter((row) =>
    typeof row?.key === "string" && Number.isFinite(row.bytes) && row.bytes > 0 && Number.isFinite(row.touched),
  ).map((row) => [row.key, row]));
  return actual.filter((key) => key !== INDEX_KEY).map((key) => {
    const size = Number(key.split(":")[1]);
    return known.get(key) ?? { key, touched: 0, bytes: Number.isInteger(size) && size >= 4 && size <= 2048 ? size * size * 12 : MAX_BYTES };
  });
}

/** Serialize eviction and metadata touches without re-saving shared pixel arrays. */
export function writeTextureCache(data: GeneratedTexture): Promise<void> {
  if (typeof indexedDB === "undefined") return Promise.resolve();
  const pending = scheduled.get(data);
  if (pending) return pending;
  const write = async () => {
    const bytes = data.albedo.byteLength + data.normal.byteLength + data.orm.byteLength;
    const key = textureCacheKey(data.look, data.size);
    const index = await cacheIndex();
    // A saved object may have been evicted by another tab; restore it if needed.
    const savePixels = !persisted.has(data) || !index.some((row) => row.key === key);
    const older = index.filter((row) => row.key !== key).sort((a, b) => a.touched - b.touched);
    let total = older.reduce((sum, row) => sum + row.bytes, bytes);
    const evicted: string[] = [];
    while (older.length && total > MAX_BYTES) {
      const row = older.shift()!;
      evicted.push(row.key); total -= row.bytes;
    }
    if (evicted.length) await delMany(evicted, cacheStore());
    const touched = Date.now();
    const next: [string, CacheRow | CacheIndex][] = [[INDEX_KEY, { rows: [...older, { key, touched, bytes }], bytes: 0, touched: 0 }]];
    if (savePixels) next.push([key, { data, touched, bytes }]);
    await setMany(next, cacheStore());
    persisted.add(data);
  };
  // Web Locks serialize other modern tabs. Key reconciliation above also
  // repairs stale bookkeeping after quota failures or writes without a lock.
  const task = writes = writes.then(async () => {
    if (typeof navigator !== "undefined" && navigator.locks) {
      let started = false;
      try {
        await navigator.locks.request("hearth-explore-textures", async () => { started = true; await write(); });
      } catch (cause) {
        if (started) throw cause; // Storage failed; don't repeat partial eviction.
        await write(); // Locks can be unavailable even when the API is exposed.
      }
    } else await write();
  }).catch(() => { /* Storage is optional; a future request retries failed saves. */ });
  scheduled.set(data, task);
  void task.then(() => scheduled.delete(data));
  return task;
}
