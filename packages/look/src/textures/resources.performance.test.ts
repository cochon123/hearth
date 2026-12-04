import { afterEach, describe, expect, it, vi } from "vitest";
import { Material, MeshStandardMaterial, type DataTexture, type Texture, type WebGLRenderer } from "three";
import type { MaterialKey, LookId } from "../ids";

const db = vi.hoisted(() => ({ rows: new Map<string, unknown>(), payloadReadBytes: 0, writes: 0 }));
vi.mock("idb-keyval", () => {
  const read = (value: unknown) => {
    const row = value as { data?: { albedo: Uint8Array; normal: Uint8Array; orm: Uint8Array } } | undefined;
    if (row?.data) db.payloadReadBytes += row.data.albedo.byteLength + row.data.normal.byteLength + row.data.orm.byteLength;
    return structuredClone(value);
  };
  return {
    createStore: () => () => undefined,
    get: async (key: string) => read(db.rows.get(key)),
    keys: async () => [...db.rows.keys()],
    entries: async () => [...db.rows].map(([key, value]) => [key, read(value)]),
    del: async (key: string) => { db.rows.delete(key); },
    delMany: async (keys: string[]) => { keys.forEach((key) => db.rows.delete(key)); },
    set: async (key: string, value: unknown) => { db.writes++; db.rows.set(key, structuredClone(value)); },
    setMany: async (entries: [string, unknown][]) => {
      for (const [key, value] of entries) { if (!key.startsWith("__")) db.writes++; db.rows.set(key, structuredClone(value)); }
    },
  };
});
import { writeTextureCache, textureCacheKey } from "./cache";
import { createMaterialLibrary } from "./index";
import { generateTexture } from "./generators";

afterEach(() => { db.rows.clear(); db.payloadReadBytes = 0; db.writes = 0; vi.unstubAllGlobals(); });
const MiB = 1024 * 1024;
const renderer = { capabilities: { getMaxAnisotropy: () => 8 } } as WebGLRenderer;

describe("memory workloads (resource bytes, not whole-process RAM)", () => {
  it("measures pixel data hydrated for 10 writes into a full 120 MiB cache", async () => {
    vi.stubGlobal("indexedDB", {});
    for (let i = 0; i < 10; i++) {
      const data = { look: "paint-matte", size: 1024, spanX: 1, spanY: 1, albedo: new Uint8Array(4 * MiB), normal: new Uint8Array(4 * MiB), orm: new Uint8Array(4 * MiB) };
      db.rows.set(`old-${i}:1024:6`, { data, touched: i, bytes: 12 * MiB });
    }
    const started = performance.now();
    for (let i = 0; i < 10; i++) await writeTextureCache(generateTexture("paint-matte", 8));
    console.info("RESOURCE_BENCH " + JSON.stringify({ workload: "cache-10-writes", pixelMiBRead: db.payloadReadBytes / MiB, elapsedMs: Math.round(performance.now() - started) }));
    expect(db.rows.has(textureCacheKey("paint-matte", 8))).toBe(true);
  });

  it.each([2, 8])("measures 12 historical looks and 80 colour edits with %i looks still used by current/before", async (liveLooks) => {
    vi.stubGlobal("Worker", undefined);
    const library = createMaterialLibrary({ renderer, quality: "beautiful" });
    const activeMaterials = new Set<Material>();
    const activeTextures = new Set<Texture>();
    const capture = (key: MaterialKey) => {
      const material = library.get(key) as MeshStandardMaterial;
      if (!activeMaterials.has(material)) { activeMaterials.add(material); material.addEventListener("dispose", () => activeMaterials.delete(material)); }
      for (const texture of [material.map, material.normalMap, material.aoMap]) if (texture && !activeTextures.has(texture)) {
        activeTextures.add(texture); texture.addEventListener("dispose", () => activeTextures.delete(texture));
      }
      return material;
    };
    const looks: LookId[] = ["paint-matte", "wood-oak", "wood-walnut", "tile-ceramic", "marble", "terrazzo", "brick-red", "concrete-raw", "grass", "gravel", "fabric-linen", "fabric-boucle"];
    const keys: MaterialKey[] = looks.map((look) => ({ look }));
    await library.prepare(keys);
    keys.forEach(capture);
    for (let i = 0; i < 80; i++) capture({ look: "paint-matte", color: `#${i.toString(16).padStart(6, "0")}` });
    const current = { look: "paint-matte" as const, color: "#00004f" };
    const before = { look: "wood-oak" as const };
    const material = capture(current), map = material.map;
    const beforeMaterial = capture(before), beforeMap = beforeMaterial.map;
    // This capability check also lets the exact workload run against the parent revision.
    if ("retain" in library) library.retain([current, ...keys.slice(1, liveLooks)]);
    let bytes = 0;
    for (const texture of activeTextures) {
      const size = (texture as DataTexture).image.width;
      for (let edge = size; edge >= 1; edge = Math.floor(edge / 2)) bytes += edge * edge * 4;
    }
    console.info("RESOURCE_BENCH " + JSON.stringify({ workload: "12-looks-80-edits", liveLooks, materials: activeMaterials.size, textures: activeTextures.size, estimatedTextureMiB: Number((bytes / MiB).toFixed(3)) }));
    expect(library.get(current)).toBe(material); expect(material.map).toBe(map);
    expect(library.get(before)).toBe(beforeMaterial); expect(beforeMaterial.map).toBe(beforeMap);
    library.dispose();
    expect(activeTextures.size).toBe(0); expect(activeMaterials.size).toBe(0);
  }, 30000);
});
