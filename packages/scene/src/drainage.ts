/**
 * What a pitched roof is finished with at its edges: a fascia board along every edge of the roof, a gutter hung from it along the eaves (the edges that run level), and a downpipe at the
 * end of each run of eaves, every other one, down to the ground. The old view draws the same; the numbers are its own.
 *
 * Worked out from the roof's planes alone (and the height of the ground, which is the one thing it takes from beyond the roof): an edge of the outline is an edge of a plane that no other
 * plane shares. Plan points are tenths of a millimetre, as everywhere in the scene.
 */
import { Geo, area2, type P2, type P3 } from "./geo";
import type { RoofSolid } from "@hearth/compiler";

const mm = (n: number): number => n * 10;

export const DRAINAGE = {
  /** The fascia: its height down from the roof's surface, and how far it stands proud of the edge. */
  fasciaMm: 250,
  fasciaProudMm: 28,
  /** The gutter's section (a box where the old view has a half round), how far out of the edge it starts, and how far below the roof's surface it hangs. */
  gutterWidthMm: 130,
  gutterHeightMm: 130,
  gutterOutMm: 25,
  gutterDropMm: 25,
  /** The downpipe's width, how far out of the eaves it stands, and how high above the ground it stops. */
  pipeMm: 70,
  pipeOutMm: 90,
  pipeAboveGroundMm: 120,
} as const;

export interface DrainageGeo {
  fascia: Geo;
  gutter: Geo;
  pipes: Geo;
}

export interface RoofEdge {
  a: P3;
  b: P3;
  /** The unit plan normal pointing away from the roof. */
  out: P2;
}

const key = (p: P3): string => `${Math.round(p.x)},${Math.round(p.y)},${Math.round(p.z)}`;

/** The edges of the outline of a roof from which a plane springs and no other plane does, with the way out of each: where its fascia and gutter go, and what a reader that draws a roof its own way hangs them on. */
export function roofEdges(roof: RoofSolid): RoofEdge[] {
  const counts = new Map<string, number>();
  const sides = (ring: readonly P3[]) => ring.map((a, i) => [a, ring[(i + 1) % ring.length]!] as const);
  const pair = (a: P3, b: P3) => [key(a), key(b)].sort().join("|");
  const slopes = roof.planes.filter((p) => p.kind === "slope");
  for (const plane of slopes) for (const [a, b] of sides(plane.ring)) counts.set(pair(a, b), (counts.get(pair(a, b)) ?? 0) + 1);
  const out: RoofEdge[] = [];
  for (const plane of slopes) {
    const turn = Math.sign(area2(plane.ring)) || 1;
    for (const [a, b] of sides(plane.ring)) {
      if (counts.get(pair(a, b)) !== 1) continue;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < mm(100)) continue;
      out.push({ a, b, out: { x: (turn * (b.y - a.y)) / len, y: (-turn * (b.x - a.x)) / len } });
    }
  }
  return out;
}

/** Fascia, gutter and downpipes of a roof, or null for a roof with no pitched plane (a flat roof has its own edge) or no edge. `ground` is the height the pipes come down to. */
export function drainageOf(roof: RoofSolid, ground: number): DrainageGeo | null {
  const edges = roofEdges(roof);
  if (edges.length === 0) return null;
  const fascia = new Geo(), gutter = new Geo(), pipes = new Geo();
  const ends = new Map<string, { p: P3; c: P2; n: number }>();
  for (const { a, b, out } of edges) {
    const shift = (p: P3, d: number): P2 => ({ x: p.x + out.x * d, y: p.y + out.y * d });
    // the board: a thin prism along the edge, from the surface down, its top following the edge
    const board = [shift(a, 0), shift(b, 0), shift(b, mm(DRAINAGE.fasciaProudMm)), shift(a, mm(DRAINAGE.fasciaProudMm))];
    const heights = [a.z, b.z, b.z, a.z];
    const at = (drop: number): P3[] => board.map((p, i) => ({ ...p, z: heights[i]! - drop }));
    fascia.face(at(mm(DRAINAGE.fasciaMm)), [], "down");
    fascia.face(at(0), [], "up");
    fascia.sides(board, (i) => heights[i]! - mm(DRAINAGE.fasciaMm), (i) => heights[i]!);
    if (Math.abs(a.z - b.z) > mm(2)) continue;
    const top = a.z - mm(DRAINAGE.gutterDropMm), bottom = top - mm(DRAINAGE.gutterHeightMm);
    const near = mm(DRAINAGE.fasciaProudMm + DRAINAGE.gutterOutMm), far = near + mm(DRAINAGE.gutterWidthMm);
    gutter.prism([shift(a, near), shift(b, near), shift(b, far), shift(a, far)], bottom, top);
    // an end is told apart by where the pipe would stand, out of this edge: at a corner two runs end at one point of the outline but at two places for a pipe, and a run cut in several
    // edges ends in one place at each join
    for (const p of [a, b]) {
      const c = shift(p, mm(DRAINAGE.pipeOutMm));
      const k = `${Math.round(c.x)},${Math.round(c.y)},${Math.round(p.z)}`;
      const seen = ends.get(k);
      if (seen) seen.n++;
      else ends.set(k, { p, c, n: 1 });
    }
  }
  // a run of eaves ends where one gutter does and no other starts: a pipe there, every other end
  let end = 0;
  for (const { p, c, n } of ends.values()) {
    if (n !== 1) continue;
    if (end++ % 2 !== 0) continue;
    const r = mm(DRAINAGE.pipeMm) / 2;
    const ring: P2[] = Array.from({ length: 8 }, (_, i) => ({ x: c.x + Math.cos((i * Math.PI) / 4 + Math.PI / 8) * r, y: c.y + Math.sin((i * Math.PI) / 4 + Math.PI / 8) * r }));
    const low = ground + mm(DRAINAGE.pipeAboveGroundMm);
    const high = p.z - mm(DRAINAGE.gutterDropMm + DRAINAGE.gutterHeightMm / 2);
    if (high > low) pipes.prism(ring, low, high);
  }
  return { fascia, gutter, pipes };
}
