/** Houses of one storey over a polygon, for the roofs: the outline of the walls, a ring of walls for each hole, and a roof of the form asked for. */
import { commit, createHistory, emptyDoc, type Doc } from "@hearth/model";

const AT = "2026-11-12T09:00:00.000Z";
const mm = (n: number) => Math.round(n * 10);

/** A storey inside the walls of a polygon (millimetres, counter-clockwise on the page's axes), a ring of walls inside it for each hole, and a roof. */
export function house(outline: [number, number][], form: string, holes: [number, number][][] = []): Doc {
  let h = createHistory(emptyDoc("roofs"));
  const run = (id: string, ops: unknown[]) => {
    const r = commit(h, { id, at: AT, author: { person: "t" }, ops } as never);
    if (!r.ok) throw new Error(`${id}: ${JSON.stringify(r.reasons.slice(0, 3))}`);
    h = r.history;
  };
  run("s", [
    { op: "datum.add", id: "d0", name: "F", elevation: mm(0) },
    { op: "datum.add", id: "d1", name: "T", elevation: mm(2700) },
    { op: "storey.add", id: "s0", name: "G", floor: "d0", top: "d1" },
    { op: "wallType.add", id: "wx", name: "X", thickness: mm(200) },
  ]);
  const ring = (pts: [number, number][], prefix: string) =>
    pts.map(([x, y], i) => ({ op: "wall.add", id: `${prefix}${i}`, storey: "s0", a: i === 0 ? { at: { x: mm(x), y: mm(y) }, as: `${prefix}n0` } : { node: `${prefix}n${i}` }, b: i === pts.length - 1 ? { node: `${prefix}n0` } : { at: { x: mm(pts[i + 1]![0]), y: mm(pts[i + 1]![1]) }, as: `${prefix}n${i + 1}` }, type: "wx" }));
  run("outer", ring(outline, "o"));
  holes.forEach((hole, k) => run(`hole${k}`, ring(hole, `h${k}_`)));
  // The yard of a courtyard is a space of its own, open to the sky, so the roof leaves it out; the rest of the house is covered.
  const yards = Object.values(h.head.spaces).filter((s) => holes.some((hole) => hole.length > 0 && Math.abs(s.anchor.x / 10 - hole.reduce((n, p) => n + p[0], 0) / hole.length) < 2000));
  if (yards.length) run("yard", yards.map((s) => ({ op: "space.set", id: s.id, intent: "open-to-sky" })));
  run("roof", [{ op: "roof.set", id: "roof", storey: "s0", form, pitch: 500, overhang: mm(450) }]);
  return h.head;
}


export const L: [number, number][] = [[0, 0], [10000, 0], [10000, 4000], [4000, 4000], [4000, 10000], [0, 10000]];
export const T: [number, number][] = [[0, 0], [12000, 0], [12000, 4000], [8000, 4000], [8000, 10000], [4000, 10000], [4000, 4000], [0, 4000]];
export const U: [number, number][] = [[0, 0], [12000, 0], [12000, 10000], [8000, 10000], [8000, 4000], [4000, 4000], [4000, 10000], [0, 10000]];
export const PLUS: [number, number][] = [[4000, 0], [8000, 0], [8000, 4000], [12000, 4000], [12000, 8000], [8000, 8000], [8000, 12000], [4000, 12000], [4000, 8000], [0, 8000], [0, 4000], [4000, 4000]];
export const FRAME: [number, number][] = [[0, 0], [20000, 0], [20000, 16000], [0, 16000]];
export const YARD: [number, number][] = [[6000, 5000], [6000, 11000], [14000, 11000], [14000, 5000]];

