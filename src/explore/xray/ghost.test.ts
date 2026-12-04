import { BoxGeometry, MeshBasicMaterial } from "three";
import { expect, it } from "vitest";
import { assemblePieces } from "../render/assemble";
import { SceneAssembly } from "../render/scene-assembly";

it("lets structure show through ghosted walls, respects floor scope, and restores solid depth", () => {
  const batches = assemblePieces(["ground", "upper"].map(levelId => ({
    elementId: `${levelId}-wall`, levelId, layer: "wall" as const, geometry: new BoxGeometry(1, 2.7, 0.2),
    material: { look: "wall-core" as const }, castShadow: true, receiveShadow: true,
  })));
  const material = new MeshBasicMaterial();
  const scene = new SceneAssembly(batches, { get: () => material, prepare: async () => {}, dispose: () => {} });
  const [ground, upper] = scene.pickMeshes;
  scene.setXray({ on: true, layers: ["structure"], wallOpacity: 0.16, scope: "level" }, "ground");
  scene.tick(1);
  expect((ground!.material as MeshBasicMaterial).depthWrite).toBe(false);
  expect(ground!.userData.treatAsOpaque).toBe(false);
  expect((upper!.material as MeshBasicMaterial).depthWrite).toBe(true);
  expect(upper!.userData.treatAsOpaque).toBe(true);
  scene.setXray({ on: false, layers: ["structure"], wallOpacity: 0.16, scope: "level" }, "ground");
  scene.tick(1);
  expect((ground!.material as MeshBasicMaterial).depthWrite).toBe(true);
  expect(ground!.userData.treatAsOpaque).toBe(true);
  scene.dispose(); material.dispose(); batches.forEach(batch => batch.geometry.dispose());
});
