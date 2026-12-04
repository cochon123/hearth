import { describe, expect, it, vi } from "vitest";

// random edits over eight houses, a scene built whole at every step: the full tier (docs/test-tiers.md). The cheap part of the incremental scene stays in scene.test.ts.
vi.setConfig({ testTimeout: 300_000 });
import { compile, compileFull, compileIncremental } from "@hearth/compiler";
import { loadHouse, realHouses, SLICE_HOUSES, structureHouse, walk } from "@hearth/compiler/testing";
import { buildScene, describeScene, updateScene, type Scene } from "./index";

/** Two scenes are the same when their meshes are: the same ids, the same keys, roles and sources, and every number of every vertex. */
function sameScene(a: Scene, b: Scene, label: string) {
  const da = describeScene(a);
  const db = describeScene(b);
  expect(da.map((m) => m.id), label).toEqual(db.map((m) => m.id));
  for (let i = 0; i < da.length; i++) {
    expect(da[i]!.data, `${label} ${da[i]!.id}`).toEqual(db[i]!.data);
    expect(da[i]!.positions.length, `${label} ${da[i]!.id} vertices`).toBe(db[i]!.positions.length);
    expect(da[i]!.positions, `${label} ${da[i]!.id} positions`).toEqual(db[i]!.positions);
    expect(da[i]!.normals, `${label} ${da[i]!.id} normals`).toEqual(db[i]!.normals);
  }
}

describe("an incremental scene is the scene, over random edits", () => {
  const starts = [...SLICE_HOUSES.map((n) => ({ label: n as string, history: loadHouse(n), seeds: [1, 2, 3], steps: 110 })), ...realHouses().filter((h) => ["bench:b01-cottage", "bench:b02-family", "bench:b11-farmhouse", "bench:b03-ranch"].includes(h.label)).map((h) => ({ label: h.label, history: h.history, seeds: [11, 12], steps: 70 }))];
  for (const s of starts) {
    it(`${s.label}: after every step of random edits, the scene updated from the changed keys is the scene built from nothing, vertex for vertex, and the meshes of what did not change are the same objects`, () => {
      let steps = 0;
      let replaced = 0;
      let total = 0;
      for (const seed of s.seeds) {
        let prev = compileFull(s.history.head);
        let scene = buildScene(prev.building);
        for (const step of walk(s.history, seed, s.steps)) {
          const next = compileIncremental(prev, step.history.head, step.patch);
          const before = new Map(scene.meshes);
          const dressed = scene.surroundings;
          scene = updateScene(scene, next.building, next.changed);
          sameScene(scene, buildScene(compile(step.history.head)), `${s.label} seed ${seed} step ${steps}`);
          for (const [id, mesh] of scene.meshes) {
            if (!next.changed.has(mesh.userData.key) && dressed.get(mesh.userData.key) === scene.surroundings.get(mesh.userData.key)) expect(before.get(id), `${id} should be kept`).toBe(mesh);
            else replaced++;
          }
          total += scene.meshes.size;
          prev = next;
          steps++;
        }
      }
      expect(steps).toBeGreaterThan(40);
      // an edit replaces some of the meshes, not all
      expect(replaced).toBeLessThan(total);
    });
  }
  it("an incremental scene over random edits that add, move and remove posts and beams is the scene built whole", () => {
    const history = structureHouse();
    let steps = 0;
    let member = 0;
    for (const seed of [21, 22, 23]) {
      let prev = compileFull(history.head);
      let s = buildScene(prev.building);
      for (const step of walk(history, seed, 90)) {
        const next = compileIncremental(prev, step.history.head, step.patch);
        s = updateScene(s, next.building, next.changed);
        sameScene(s, buildScene(compile(step.history.head)), `structure seed ${seed} step ${steps}`);
        if ([...next.changed].some((k) => k.startsWith("post/") || k.startsWith("beam/"))) member++;
        prev = next;
        steps++;
      }
    }
    expect(steps).toBeGreaterThan(100);
    // and the walk did change posts and beams: the test is not over a scene that never moved
    expect(member).toBeGreaterThan(20);
  });
});
