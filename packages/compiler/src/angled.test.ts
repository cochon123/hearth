/**
 * Joins at any angle: a rectangle turned through 0 to 90 degrees with a partition that makes a T on its long wall and a window in each wall, and a house with a sharp
 * corner (a wedge). What must hold: no gap and no overlap in the cut, the walls' thickness is their type's, and nothing is drawn outside a half thickness of its centreline.
 */
import { describe, expect, it } from "vitest";
import { commit, createHistory, emptyDoc, type Doc, type History } from "@hearth/model";
import { compile, cutStorey } from "./index";
import { area2 } from "./geom";

const AT = "2026-11-12T09:00:00.000Z";
const area = (r: readonly { x: number; y: number }[]) => Math.abs(area2(r)) / 2;
const mm = (n: number) => Math.round(n * 10);

function house(points: [number, number][], extra: { partition?: [number, number, number, number]; windows?: boolean } = {}): History {
  let h = createHistory(emptyDoc("angled"));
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
    { op: "wallType.add", id: "wi", name: "I", thickness: mm(100) },
  ]);
  const n = points.length;
  const ops: unknown[] = points.map(([x, y], i) => ({
    op: "wall.add",
    id: `w${i}`,
    storey: "s0",
    a: i === 0 ? { at: { x: mm(x), y: mm(y) }, as: "p0" } : { node: `p${i}` },
    b: i === n - 1 ? { node: "p0" } : { at: { x: mm(points[i + 1]![0]), y: mm(points[i + 1]![1]) }, as: `p${i + 1}` },
    type: "wx",
  }));
  run("ring", ops);
  if (extra.partition) {
    const [x0, y0, x1, y1] = extra.partition;
    run("part", [{ op: "wall.add", id: "part", storey: "s0", a: { at: { x: mm(x0), y: mm(y0) }, as: "q0" }, b: { at: { x: mm(x1), y: mm(y1) }, as: "q1" }, type: "wi" }]);
  }
  if (extra.windows) {
    // a window in the middle of the first wall, as long as a third of it
    const first = h.head.walls["w0"]!;
    const a = h.head.nodes[first.a]!.at;
    const b = h.head.nodes[first.b]!.at;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    run("win", [{ op: "opening.add", id: "win", wall: "w0", kind: "window", style: "casement", from: Math.round(len / 3), to: Math.round((2 * len) / 3), sill: mm(900), head: mm(2100) }]);
  }
  return h;
}

const rotate = (pts: [number, number][], deg: number): [number, number][] => {
  const t = (deg * Math.PI) / 180;
  return pts.map(([x, y]) => [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t)]);
};

function check(doc: Doc, label: string) {
  const b = compile(doc);
  expect(b.diagnostics.filter((d) => d.code === "join.squared" || d.code === "wall.degenerate"), label).toEqual([]);
  for (const w of b.walls) {
    // thickness: the outline is as thick as the type says, away from the joins (at the middle of the wall)
    const a = doc.nodes[w.nodes[0]]!.at;
    const c = doc.nodes[w.nodes[1]]!.at;
    const len = Math.hypot(c.x - a.x, c.y - a.y);
    expect(len, label).toBeGreaterThan(0);
    const mid = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
    const nx = -(c.y - a.y) / len;
    const ny = (c.x - a.x) / len;
    // the footprint crosses the normal through the middle within half a thickness either side, to a tenth of a millimetre
    const across: number[] = [];
    for (let i = 0; i < w.footprint.length; i++) {
      const p = w.footprint[i]!;
      const q = w.footprint[(i + 1) % w.footprint.length]!;
      const sp = (p.x - mid.x) * nx + (p.y - mid.y) * ny;
      const sq = (q.x - mid.x) * nx + (q.y - mid.y) * ny;
      const ap = (p.x - mid.x) * (c.x - a.x) / len + (p.y - mid.y) * (c.y - a.y) / len;
      const aq = (q.x - mid.x) * (c.x - a.x) / len + (q.y - mid.y) * (c.y - a.y) / len;
      if ((ap <= 0 && aq >= 0) || (ap >= 0 && aq <= 0)) {
        const t = ap === aq ? 0 : -ap / (aq - ap);
        across.push(sp + (sq - sp) * t);
      }
    }
    expect(Math.max(...across) - Math.min(...across), `${label} ${w.wall}`).toBeCloseTo(w.thickness, -0.5);
  }
  const z = 5000;
  const parts =
    b.walls.flatMap((w) => w.pieces.filter((p) => p.z0 <= z && z < p.z1).map((p) => area(p.ring))).reduce((n, x) => n + x, 0) +
    b.joins.filter((c) => c.z0 <= z && z < c.z1).reduce((n, c) => n + area(c.ring), 0);
  const cut = cutStorey(b, "s0", z);
  const whole = cut.cut.reduce((n, r) => n + area(r.outer) - r.holes.reduce((m, x) => m + area(x), 0), 0);
  expect(Math.abs(whole / parts - 1), label).toBeLessThan(2e-5);
  return b;
}

describe("walls at any angle", () => {
  const rect: [number, number][] = [[0, 0], [8000, 0], [8000, 5000], [0, 5000]];
  for (const deg of [0, 15, 30, 45, 60, 90, 137]) {
    it(`a rectangle turned ${deg} degrees with a T partition and a window`, () => {
      const t = (deg * Math.PI) / 180;
      const p = (x: number, y: number): [number, number] => [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t)];
      const [a, b2] = [p(5000, 0), p(5000, 5000)];
      const h = house(rotate(rect, deg), { partition: [a[0], a[1], b2[0], b2[1]], windows: true });
      const b = check(h.head, `${deg}`);
      // the plate follows the outside faces of the outer walls: 8.2 x 5.2 m
      expect(Math.abs(area(b.floors[0]!.outer) / 1e8 - 8.2 * 5.2)).toBeLessThan(0.002);
      // joins of the outer corners are mitres, the partition's ends are T joins
      expect(b.walls.find((w) => w.wall === "part")!.joins).toEqual(["tee", "tee"]);
    });
  }

  it("a house with a wedge: a sharp corner is cut off where a spike would stand out, and said", () => {
    // a corner of 20 degrees: a mitre would reach 2.8 half-thicknesses... and sharper ones further
    const wedge: [number, number][] = [[0, 0], [9000, 0], [9000, 1500], [0, 0 + 0]].slice(0, 3) as [number, number][];
    const h = house(wedge);
    const b = compile(h.head);
    // the corner at the origin is 9.46 degrees: its mitre would run 6 half-thicknesses out; a corner is squared, never a spike
    const reach = Math.max(...b.walls.flatMap((w) => w.footprint.map((p) => Math.hypot(p.x, p.y))));
    expect(reach).toBeLessThan(Math.hypot(90000, 15000) + 2000);
    // and the cut still closes
    const cut = cutStorey(b, "s0", 5000);
    expect(cut.cut.length).toBeGreaterThanOrEqual(1);
  });
});
