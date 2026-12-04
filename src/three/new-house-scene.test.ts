import { describe, expect, it, vi } from "vitest";
import { MeshStandardMaterial } from "three";
import { createSampleHouse } from "@/core/samples/two-storey";
import { createEmptyHouse } from "@/core/samples/empty";
import { buildScene, describeScene, disposeScene } from "@hearth/scene";
import { materialKeyString, type CladdingLibrary, type MaterialKey } from "@hearth/look";
import { compileLive } from "@/editor/compiled-house";
import { aWindow, edit, open, parts, slide } from "@/editor/compile-view.fixtures";

// The old house's finishes are what the look of a wall is read from: the test sets them.
// (each house version has its own, as the real ones do: they are read from the house)
const finishes = vi.hoisted(() => ({ faces: new WeakMap<object, Map<string, { key: { look: string } }>>() }));
vi.mock("./look/exterior", () => ({ exteriorFacesOf: (house: object) => finishes.faces.get(house) ?? new Map(), roofCoveringsOf: () => new Map() }));
import { sceneFor } from "./new-house";

const NOW = "2026-01-01T00:00:00.000Z";
function library(): CladdingLibrary & { asked: Set<string> } {
  const made = new Map<string, MeshStandardMaterial>();
  const asked = new Set<string>();
  return {
    asked,
    get(key: MaterialKey) {
      const id = materialKeyString(key);
      asked.add(id);
      if (!made.has(id)) made.set(id, new MeshStandardMaterial({ name: id }));
      return made.get(id)!;
    },
    async prepare() {},
  };
}

describe("the new view's scene, from one house version to the next", () => {
  it("drops the preview's storeys and picks when the same house goes back to empty", async () => {
    const p = await parts();
    const preview = open(createSampleHouse(NOW));
    const main = open({ ...createEmptyHouse(NOW), id: preview.model.id });
    const lib = library();
    const first = compileLive(p, preview.model, preview, null);
    const scene = sceneFor(first, lib);
    expect(scene.meshes.size).toBeGreaterThan(0);
    const empty = compileLive(p, main.model, main, first);
    const next = sceneFor(empty, lib);
    expect(empty.storeyOfLevel.size).toBe(1);
    expect(next.meshes.size).toBe(0);
    expect(next.group.children).toHaveLength(0);
    disposeScene(next);
  });

  it("replaces only the meshes of what the edit changed, in the same scene, and ends as the scene built whole", async () => {
    const p = await parts();
    const live0 = open(createSampleHouse(NOW));
    const first = compileLive(p, live0.model, live0, null);
    const lib = library();
    const scene = sceneFor(first, lib);
    const before = new Map(scene.meshes);

    const w = aWindow(live0.model);
    const live1 = edit(live0, slide(w.id, w.offsetMm + 150));
    const second = compileLive(p, live1.model, live1, first);
    const again = sceneFor(second, lib);

    expect(again).toBe(scene);
    expect(sceneFor(second, lib)).toBe(scene);
    let kept = 0, replaced = 0;
    for (const [id, mesh] of scene.meshes) {
      if (before.get(id) === mesh) kept++;
      else replaced++;
    }
    expect(replaced).toBeGreaterThan(0);
    expect(kept).toBeGreaterThan(replaced);
    const whole = buildScene(p.compileFull(live1.history.head).building, { looks: lib });
    const a = describeScene(scene), b = describeScene(whole);
    expect(a.map((m) => m.id)).toEqual(b.map((m) => m.id));
    for (let i = 0; i < a.length; i++) expect(a[i]!.positions, a[i]!.id).toEqual(b[i]!.positions);
    disposeScene(whole);
    disposeScene(scene);
  });

  it("makes a wall again when only its finish changed (the document is the same, the wall is not clad as it was)", async () => {
    const p = await parts();
    const live = open(createSampleHouse(NOW));
    const first = compileLive(p, live.model, live, null);
    const lib = library();
    const scene = sceneFor(first, lib);
    const wall = first.building.walls.find((w) => {
      const old = first.oldIdOf(`walls/${w.wall}`);
      return old && scene.meshes.get(w.id)?.userData.kind === "wall" && Array.isArray(scene.meshes.get(w.id)!.material);
    })!;
    const old = first.oldIdOf(`walls/${wall.wall}`)!;
    const before = new Map(scene.meshes);

    // the person changes the cladding of that wall: nothing in the model changes, the house does
    const repainted = { ...live.model };
    finishes.faces.set(repainted, new Map([[old, { key: { look: "brick-red" } }]]));
    const painted = compileLive(p, repainted, live, first);
    expect(painted.changed!.size).toBe(0);
    const again = sceneFor(painted, lib);

    expect(again).toBe(scene);
    expect(scene.meshes.get(wall.id)).not.toBe(before.get(wall.id));
    expect(lib.asked.has("brick-red")).toBe(true);
    // and nothing else was touched
    let replaced = 0;
    for (const [id, mesh] of scene.meshes) if (before.get(id) !== mesh) replaced++;
    expect(replaced).toBeLessThan(scene.meshes.size / 3);
    disposeScene(scene);
  });
});
