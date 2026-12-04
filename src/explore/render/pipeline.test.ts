import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, MeshStandardMaterial } from "three";
import { createEmptyHouse } from "@/core/samples/empty";
import { buildExploreHouse, disposeBuild } from "./prepare";
import type { ExplorePiece } from "../contracts";

const spy = vi.hoisted(() => ({ built: [] as { id: string; dispose: () => void }[] }));
vi.mock("../build/architecture", () => ({
  buildArchitecture: ({ level }: { level: { id: string } }): ExplorePiece[] => {
    const geometry = new BoxGeometry(1, 1, 1);
    const dispose = vi.spyOn(geometry, "dispose");
    spy.built.push({ id: level.id, dispose });
    return [{ elementId: "surface", levelId: level.id, layer: "wall", geometry, material: { look: "paint-matte" }, castShadow: true, receiveShadow: true }];
  },
}));
vi.mock("@hearth/scene", async (original) => ({ ...await original<typeof import("@hearth/scene")>(), buildSite: () => [] }));
vi.mock("../props", () => ({ buildProps: () => ({ pieces: [], lights: [] }) }));

describe("preparation lifecycle", () => {
  it("prepares material keys before BVH assembly and can rebuild just one storey", async () => {
    const model = createEmptyHouse();
    model.levels.push({ id: "upper", name: "Upper", elevationMm: 3000, heightMm: 3000, order: 1 });
    const material = new MeshStandardMaterial();
    const prepare = vi.fn(async () => {});
    const build = await buildExploreHouse({ model, quality: "beautiful", hiddenIds: [], levels: ["upper"], site: false, materials: { prepare, get: () => material, dispose: () => {} } });
    expect(prepare).toHaveBeenCalledOnce(); expect(build.batches).toHaveLength(1);
    expect(build.batches[0]!.levelId).toBe("upper"); expect(build.batches[0]!.geometry.boundsTree).toBeTruthy();
    disposeBuild(build); material.dispose();
  });
  it("disposes produced pieces when material preparation is interrupted", async () => {
    spy.built.length = 0;
    const abort = new AbortController();
    const model = createEmptyHouse();
    await expect(buildExploreHouse({ model, quality: "beautiful", hiddenIds: [], signal: abort.signal, materials: { prepare: async () => { abort.abort(); }, get: () => { throw new Error("unused"); }, dispose: () => {} } })).rejects.toMatchObject({ name: "AbortError" });
    expect(spy.built).toHaveLength(1); expect(spy.built[0]!.dispose).toHaveBeenCalled();
  });
});
