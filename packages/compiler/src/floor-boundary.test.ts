/** The plate found from the boundary of the wall graph is the plate found by union of pieces, to the byte, on every storey of every house. */
import { describe, expect, it } from "vitest";
import { canonicalText } from "./canonical";
import { partitionError, platesBothWays } from "./partition";
import { area2, locate } from "./geom";
import { compile } from "./compile";
const a2 = (r: readonly { x: number; y: number }[]) => Math.abs(area2(r)) / 2;
import { loadDoc, SLICE_HOUSES } from "./houses";
import { realHouses } from "../scripts/real-houses";
import { walk } from "../scripts/edits-random";
import { loadHouse } from "./houses";

describe("the floor from the boundary is the floor from the union", () => {
  const docs = [...SLICE_HOUSES.map((n) => ({ label: n as string, doc: loadDoc(n) })), ...realHouses().map((h) => ({ label: h.label, doc: h.doc }))];
  for (const { label, doc } of docs) {
    it(label, () => {
      for (const p of platesBothWays(doc)) expect(canonicalText(p.b), `${label} ${p.label}`).toBe(canonicalText(p.a));
    });
  }
  it("and after random edits the floor is the same floor to a hundredth of its area (a random edit can make walls so slanted and thick that the pieces of the union make a sliver of their own; the boundary does not)", () => {
    const area = (plates: unknown): number => (plates as { outer: { x: number; y: number }[]; holes: { x: number; y: number }[][] }[]).reduce((n, p) => n + a2(p.outer) - p.holes.reduce((m, h) => m + a2(h), 0), 0);
    let steps = 0;
    let identical = 0;
    let clean = 0;
    let gaveUp = 0;
    for (const name of SLICE_HOUSES) {
      for (const step of walk(loadHouse(name), 7, 120)) {
        const part = partitionError(step.history.head);
        for (const p of platesBothWays(step.history.head)) {
          // the boundary walk gives up (null) where a corner it works out is not in the walls round it: the compile then has the union
          if (p.b === null) {
            gaveUp++;
            continue;
          }
          if (area(p.a) === 0 && area(p.b) === 0) continue;
          expect(Math.abs(area(p.b) / area(p.a) - 1), `${name} ${p.label}`).toBeLessThan(0.01);
          steps++;
          const q = part.get(p.label)!;
          if (q.error < 1e-9 && q.strayHoles === 0) {
            clean++;
            if (canonicalText(p.b) === canonicalText(p.a)) identical++;
          }
        }
      }
    }
    expect(steps).toBeGreaterThan(200);
    // The states of a random walk that are the very same plates: those where the joins are plain. The rest differ in a vertex or two near a joint of slanted, thick walls (the
    // union walks along the pieces' cut edges, the boundary along the walls' faces), by far less than the hundredth of the area asked above.
    expect(gaveUp).toBeLessThan(steps / 10);
    expect(clean).toBeGreaterThan(100);
    expect(identical / clean).toBeGreaterThan(0.5);
  });
});

describe("every vertex of a floor is on the walls", () => {
  it("on every plate of every house and after every step of random walks (seed 77 among them), each vertex lies in or on a wall's outline, a corner's cap or a room's: none is a unit or two off the pieces", () => {
    const pieces = (b: ReturnType<typeof compile>, storey: string) => [...b.walls.filter((w) => w.storey === storey).map((w) => w.footprint), ...b.joins.filter((c) => c.storey === storey).map((c) => c.ring), ...b.rooms.filter((r) => r.storey === storey).flatMap((r) => [r.ring, ...r.holes])];
    const off: string[] = [];
    let plates = 0;
    const check = (label: string, doc: Parameters<typeof compile>[0]) => {
      const b = compile(doc);
      for (const f of b.floors) {
        plates++;
        const ps = pieces(b, f.storey);
        for (const ring of [f.outer, ...f.holes]) for (const v of ring) if (!ps.some((p) => locate(v, p) !== "outside")) off.push(`${label} ${f.id} ${JSON.stringify(v)}`);
      }
    };
    for (const n of SLICE_HOUSES) {
      check(n, loadDoc(n));
      for (const seed of [77, 78, 79]) for (const step of walk(loadHouse(n), seed, 120)) check(`${n} seed ${seed}`, step.history.head);
    }
    for (const h of realHouses()) check(h.label, h.doc);
    expect(plates).toBeGreaterThan(400);
    expect(off).toEqual([]);
    // a full compile of every step of every walk: it takes a few seconds alone and more beside other work
  }, 900_000);  // a correctness sweep: 34 s at load 20, and it asserts no time
});
