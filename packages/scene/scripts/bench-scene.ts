/**
 * What the scene costs as the storey grows (a grid of rooms with a door in every inside wall, a window in every outside one and a hip roof; 220, 480 and 1 012 walls): the building
 * compiled, the scene built whole, its meshes and triangles, and, for one door moved, the compile and the scene updated from its changed keys against the whole. Median of 15.
 *
 *   tsx packages/scene/scripts/bench-scene.ts [sizes...]
 */
import { loadavg } from "node:os";
import { commit } from "@hearth/model";
import { compileFull, compileIncremental } from "@hearth/compiler";
import { grid } from "@hearth/compiler/testing";
import { buildScene, sceneStats, updateScene } from "../src/index";

const AT = "2026-11-12T09:00:00.000Z";
const mm = (n: number) => Math.round(n * 10);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const time = <T>(f: () => T): [number, T] => {
  const s = performance.now();
  const r = f();
  return [performance.now() - s, r];
};

console.log(`load average at the start: ${loadavg().map((x) => x.toFixed(1)).join(" ")}`);
console.log("walls  meshes  triangles   compile   scene (whole)   |  one door moved: compile (incr.)  scene (incr.)  meshes replaced  |  whole again: compile + scene");
for (const n of process.argv.slice(2).map(Number).filter(Boolean).length ? process.argv.slice(2).map(Number).filter(Boolean) : [10, 15, 22]) {
  const h = grid(n, true);
  const compileT: number[] = [], sceneT: number[] = [], incC: number[] = [], incS: number[] = [], whole: number[] = [], replaced: number[] = [];
  let stats = { meshes: 0, triangles: 0, vertices: 0 };
  let prev = compileFull(h.head);
  let scene = buildScene(prev.building);
  let cur = h;
  for (let i = 0; i < 17; i++) {
    const [tc, c] = time(() => compileFull(h.head));
    const [ts, s] = time(() => buildScene(c.building));
    if (i >= 2) { compileT.push(tc); sceneT.push(ts); }
    stats = sceneStats(s);
    const r = commit(cur, { id: `m${n}.${i}`, at: AT, author: { person: "b" }, ops: [{ op: "opening.move", id: `oh${i % n}_${1 + (i % (n - 1))}`, from: mm(1500 + 100 * (1 + (i % 3))), to: mm(2400 + 100 * (1 + (i % 3))) }] } as never);
    if (!r.ok) throw new Error(JSON.stringify(r.reasons.slice(0, 2)));
    cur = r.history;
    const [tic, next] = time(() => compileIncremental(prev, cur.head, r.entry.patch));
    const [tis, upd] = time(() => updateScene(scene, next.building, next.changed));
    scene = upd;
    const [tw, whole2] = time(() => buildScene(compileFull(cur.head).building));
    void whole2;
    if (i >= 2) { incC.push(tic); incS.push(tis); whole.push(tw); replaced.push(next.changed.size); }
    prev = next;
  }
  console.log(`${String(Object.keys(h.head.walls).length).padStart(5)} ${String(stats.meshes).padStart(7)} ${String(stats.triangles).padStart(10)} ${median(compileT).toFixed(1).padStart(8)} ms ${median(sceneT).toFixed(1).padStart(10)} ms   |  ${median(incC).toFixed(2).padStart(12)} ms ${median(incS).toFixed(2).padStart(14)} ms ${String(median(replaced)).padStart(10)} keys   |  ${median(whole).toFixed(1).padStart(10)} ms`);
}
