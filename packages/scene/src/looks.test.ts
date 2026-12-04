import { describe, expect, it } from "vitest";
import { MeshStandardMaterial } from "three";
import { materialKeyString, type CladdingLibrary, type MaterialKey } from "@hearth/look";
import { compile } from "@hearth/compiler";
import { loadHouse } from "@hearth/compiler/testing";
import { buildScene, disposeScene, prepareScene, sceneStats, updateScene } from "./index";

/** A library that hands out one plain material per look and notes which it was asked for. */
function library(): CladdingLibrary & { asked: Set<string>; prepared: string[][] } {
  const made = new Map<string, MeshStandardMaterial>();
  const asked = new Set<string>();
  const prepared: string[][] = [];
  return {
    asked,
    prepared,
    get(key: MaterialKey) {
      const id = materialKeyString(key);
      asked.add(id);
      if (!made.has(id)) made.set(id, new MeshStandardMaterial({ name: id }));
      return made.get(id)!;
    },
    async prepare(keys) {
      prepared.push(keys.map(materialKeyString));
    },
  };
}

describe("a scene with looks", () => {
  const b = compile(loadHouse("slice").head);

  it("has the same triangles with looks as without: it only groups them", () => {
    const flat = buildScene(b), clad = buildScene(b, { looks: library() });
    expect(sceneStats(clad).triangles).toBe(sceneStats(flat).triangles);
    expect(sceneStats(clad).meshes).toBe(sceneStats(flat).meshes);
    disposeScene(flat);
    disposeScene(clad);
  });

  it("clads the faces that look outdoors, with texture coordinates in metres, and keeps the rest flat", () => {
    const looks = library();
    const scene = buildScene(b, { looks });
    const walls = [...scene.meshes.values()].filter((m) => Array.isArray(m.material) && m.userData.kind === "wall");
    expect(walls.length).toBeGreaterThan(0);
    for (const mesh of walls) {
      const [outside, inside] = mesh.material as MeshStandardMaterial[];
      expect(outside!.name).toBe("render-smooth");
      expect(inside).toBe(scene.materials[mesh.userData.role as "wall"]);
      expect(mesh.geometry.getAttribute("uv")).toBeDefined();
      const groups = mesh.geometry.groups;
      expect(groups).toHaveLength(2);
      expect(groups[0]!.count + groups[1]!.count).toBe(mesh.geometry.getAttribute("position").count);
      expect(groups[0]!.count).toBeGreaterThan(0);
    }
    expect(looks.asked.has("render-smooth")).toBe(true);
    disposeScene(scene);
  });

  it("clads a gable end like the wall under it: the end of the crown that looks outdoors takes the cladding", () => {
    const scene = buildScene(b, { looks: library() });
    const gables = [...scene.meshes.values()].filter((m) => m.userData.kind === "crown" && m.userData.id.startsWith("crown/wall/"));
    expect(gables.length).toBeGreaterThan(0);
    const clad = gables.filter((m) => Array.isArray(m.material) && m.geometry.groups[0]!.count > 0);
    // a gable on an outside wall has its outside face clad; at least the gable end of the sample house does
    expect(clad.length).toBeGreaterThan(0);
    for (const mesh of clad) expect((mesh.material as MeshStandardMaterial[])[0]!.name).toBe("render-smooth");
    disposeScene(scene);
  });

  it("covers the roof, with the underside and edge in painted soffit", () => {
    const scene = buildScene(b, { looks: library() });
    const roofs = [...scene.meshes.values()].filter((m) => m.userData.kind === "roof");
    expect(roofs.length).toBeGreaterThan(0);
    for (const roof of roofs) {
      expect(Array.isArray(roof.material)).toBe(true);
      expect((roof.material as MeshStandardMaterial[])[1]).toBe(scene.soffit);
      expect(roof.geometry.groups).toHaveLength(2);
    }
    disposeScene(scene);
  });

  it("uses the look the caller names, and waits for its pictures before it asks for a redraw", async () => {
    const looks = library();
    const scene = buildScene(b, { looks, look: (part) => (part.outdoors ? { look: "brick-red" } : undefined) });
    await prepareScene(scene);
    expect(looks.prepared.at(-1)).toEqual(["brick-red"]);
    expect([...scene.meshes.values()].some((m) => Array.isArray(m.material) && (m.material as MeshStandardMaterial[])[0]!.name === "brick-red")).toBe(true);
    disposeScene(scene);
  });

  it("builds the meshes an edit changes the same way, and leaves the rest as they were", () => {
    const looks = library();
    const scene = buildScene(b, { looks });
    const before = new Map(scene.meshes);
    const wall = [...scene.meshes.values()].find((m) => m.userData.kind === "wall" && Array.isArray(m.material))!;
    const key = (wall.userData as { key: string }).key;
    updateScene(scene, b, new Set([key]));
    const rebuilt = scene.meshes.get(wall.name)!;
    expect(rebuilt).not.toBe(wall);
    expect(Array.isArray(rebuilt.material)).toBe(true);
    expect(rebuilt.geometry.groups).toHaveLength(2);
    const same = [...scene.meshes].filter(([id, m]) => before.get(id) === m).length;
    expect(same).toBeGreaterThan(0);
    disposeScene(scene);
  });

  it("is plain flat paint when nobody brings a library, as it always was", () => {
    const scene = buildScene(b);
    expect([...scene.meshes.values()].every((m) => !Array.isArray(m.material))).toBe(true);
    disposeScene(scene);
  });
});
