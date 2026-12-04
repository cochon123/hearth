/** A grid of rooms (n x n, 2n(n+1) walls), plain or with a door in every inside wall and a window in every outside one, and a hip roof over it. What the benches compile. */
import { commit, createHistory, emptyDoc, type History } from "@hearth/model";

const AT = "2026-11-12T09:00:00.000Z";
const mm = (n: number) => Math.round(n * 10) as never;
export const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

export function grid(n: number, openings: boolean): History {
  let h = createHistory(emptyDoc("grid"));
  const run = (id: string, ops: unknown[]) => {
    const r = commit(h, { id, at: AT, author: { person: "bench" }, ops } as never);
    if (!r.ok) throw new Error(`${id}: ${JSON.stringify(r.reasons.slice(0, 2))}`);
    h = r.history;
  };
  run("setup", [
    { op: "datum.add", id: "d0", name: "Floor", elevation: mm(0) },
    { op: "datum.add", id: "d1", name: "Plate", elevation: mm(2700) },
    { op: "storey.add", id: "s0", name: "Ground", floor: "d0", top: "d1" },
    { op: "wallType.add", id: "wt", name: "Wall", thickness: mm(150) },
  ]);
  const cell = 4000;
  const node = (i: number, j: number) => `n${i}_${j}`;
  const ops: unknown[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i < n; i++) ops.push({ op: "wall.add", id: `h${i}_${j}`, storey: "s0", a: i === 0 ? { at: { x: 0, y: mm(j * cell) }, as: node(0, j) } : { node: node(i, j) }, b: { at: { x: mm((i + 1) * cell), y: mm(j * cell) }, as: node(i + 1, j) }, type: "wt" });
  for (let i = 0; i <= n; i++) for (let j = 0; j < n; j++) ops.push({ op: "wall.add", id: `v${i}_${j}`, storey: "s0", a: { node: node(i, j) }, b: { node: node(i, j + 1) }, type: "wt" });
  for (let k = 0, part = 0; k < ops.length; k += 500, part++) run(`grid${part}`, ops.slice(k, k + 500));
  if (openings) {
    const o: unknown[] = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i < n; i++) o.push({ op: "opening.add", id: `oh${i}_${j}`, wall: `h${i}_${j}`, kind: j === 0 || j === n ? "window" : "door", style: j === 0 || j === n ? "casement" : "single", from: mm(1500), to: mm(2400), sill: mm(j === 0 || j === n ? 900 : 0), head: mm(2100), swing: "left" });
    for (let i = 0; i <= n; i++) for (let j = 0; j < n; j++) o.push({ op: "opening.add", id: `ov${i}_${j}`, wall: `v${i}_${j}`, kind: i === 0 || i === n ? "window" : "door", style: i === 0 || i === n ? "casement" : "single", from: mm(1500), to: mm(2400), sill: mm(i === 0 || i === n ? 900 : 0), head: mm(2100), swing: "right" });
    for (let k = 0, part = 0; k < o.length; k += 500, part++) run(`open${part}`, o.slice(k, k + 500));
  }
  run("roof", [{ op: "roof.set", id: "roof", storey: "s0", form: "hip", pitch: 500, overhang: mm(450) }]);
  return h;
}

