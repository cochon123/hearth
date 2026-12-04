/**
 * Roofs over outlines that are not convex: an L, a T, a U, a plus and a courtyard, with a hip roof (hips over the corners that turn in, valleys over the corners that turn out),
 * and a gable roof, a shed and a flat one over the same walls. What must hold: the planes tile the outline, every corner of a plane is at the height the plane gives it, the ridge
 * of a wing is as high as the pitch says, nothing is left `unresolved`.
 */
import { describe, expect, it } from "vitest";
import { commit, roofPlates, type Doc } from "@hearth/model";
import { compile, type ResolvedBuilding, type RoofPlane } from "./index";
import { area2 } from "./geom";
import { loadHouse } from "./houses";
import { FRAME, house, L, PLUS, T, U, YARD } from "../scripts/shapes";

const AT = "2026-11-12T09:00:00.000Z";
const mm = (n: number) => Math.round(n * 10);
const area = (r: readonly { x: number; y: number }[]) => Math.abs(area2(r)) / 2;

/** The roof's planes tile its outline (the outline the model makes: its roofPlates), and each is a plane. */
function checkTiling(doc: Doc, b: ResolvedBuilding, label: string) {
  const roof = b.roofs[0]!;
  const outline = roofPlates(doc, doc.roofs["roof"]!).reduce((n, p) => n + area(p.outer) - p.holes.reduce((m, h) => m + area(h), 0), 0);
  const planes = roof.planes.filter((p) => p.kind === "slope");
  const tiled = planes.reduce((n, p) => n + area(p.ring), 0);
  expect(Math.abs(tiled / outline - 1), `${label}: planes ${tiled} outline ${outline}`).toBeLessThan(1e-4);
  for (const p of planes) expect(isPlane(p), `${label}: a plane that is not flat`).toBe(true);
  expect(b.diagnostics.filter((d) => d.code === "roof.unresolved"), label).toEqual([]);
}

/** Every corner of the ring is on one plane (to a rounding of a tenth of a millimetre or two). */
function isPlane(p: RoofPlane): boolean {
  const r = p.ring;
  for (let i = 0; i < r.length; i++)
    for (let j = i + 1; j < r.length; j++)
      for (let k = j + 1; k < r.length; k++) {
        const [a, b, c] = [r[i]!, r[j]!, r[k]!];
        const det = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        if (Math.abs(det) < 1e6) continue;
        const gx = ((b.z - a.z) * (c.y - a.y) - (b.y - a.y) * (c.z - a.z)) / det;
        const gy = ((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / det;
        return r.every((q) => Math.abs(a.z + gx * (q.x - a.x) + gy * (q.y - a.y) - q.z) < 6);
      }
  return true;
}

describe("a hip roof over an outline that is not convex", () => {
  const cases: [string, [number, number][], number][] = [
    ["an L", L, 6],
    ["a T", T, 8],
    ["a U", U, 8],
    ["a plus", PLUS, 12],
  ];
  for (const [name, outline, faces] of cases) {
    it(`${name}: one plane for each edge, tiling the outline`, () => {
      const doc = house(outline, "hip");
      const b = compile(doc);
      expect(b.roofs[0]!.planes).toHaveLength(faces);
      checkTiling(doc, b, name);
    });
  }

  it("an L: the ridge of each arm is as high as the pitch says, and the corner that turns in has no ridge over it", () => {
    const doc = house(L, "hip");
    const b = compile(doc);
    const roof = b.roofs[0]!;
    // an arm is 4 000 between the walls' centrelines, 5 100 from eave to eave (half a wall and the overhang each side): 50 % of 2 550 over the plate at 2.7 m
    const top = Math.max(...roof.planes.flatMap((p) => p.ring.map((q) => q.z)));
    expect(top).toBe(mm(2700) + Math.round(0.5 * mm(2550)));
    // the lowest corner is on the eaves
    expect(Math.min(...roof.planes.flatMap((p) => p.ring.map((q) => q.z)))).toBe(mm(2700));
    // the corner that turns in, (4 000, 4 000) on the centreline, is inside the roof, at 0.55 m from each edge's line
    const reflex = roof.planes.flatMap((p) => p.ring).filter((q) => q.x === mm(4550) && q.y === mm(4550));
    expect(reflex.length).toBeGreaterThan(0);
    expect(new Set(reflex.map((q) => q.z))).toEqual(new Set([mm(2700)]));
  });

  it("a courtyard: eight planes, the yard left open, eaves round the yard as round the house", () => {
    const doc = house(FRAME, "hip", [YARD]);
    const b = compile(doc);
    checkTiling(doc, b, "courtyard");
    expect(b.roofs[0]!.planes).toHaveLength(8);
    // the ring is 5 000 wide top and bottom and 6 000 wide at the sides (between centrelines), 1 100 more from eave to eave (half a wall and the overhang, on each side): the highest ridge is
    // over the widest part, at half its half width
    const top = Math.max(...b.roofs[0]!.planes.flatMap((p) => p.ring.map((q) => q.z)));
    expect(top).toBe(mm(2700) + Math.round(0.5 * mm(3550)));
  });

  it("the courtyard house of the slice, with its flat roof made a hip: the same", () => {
    const h = loadHouse("courtyard");
    const r = commit(h, { id: "hip", at: AT, author: { person: "t" }, ops: [{ op: "roof.set", id: "roof_main", storey: "s_ground", form: "hip", pitch: 500, overhang: mm(450) }] } as never);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const b = compile(r.history.head);
    expect(b.diagnostics.filter((d) => d.code === "roof.unresolved")).toEqual([]);
    expect(b.roofs[0]!.planes.length).toBeGreaterThanOrEqual(8);
    expect(b.roofs[0]!.planes.every((p) => p.kind === "slope")).toBe(true);
  });

  it("a gable over an L is made as a hip and says so; a shed is one plane; a flat roof is flat", () => {
    const g = compile(house(L, "gable"));
    expect(g.diagnostics.map((d) => d.code)).toContain("roof.form-changed");
    expect(g.roofs[0]!.planes).toHaveLength(6);
    const s = compile(house(L, "shed"));
    expect(s.roofs[0]!.planes).toHaveLength(1);
    expect(s.roofs[0]!.gables.length).toBe(5);
    const f = compile(house(L, "flat"));
    expect(f.roofs[0]!.planes.map((p) => p.kind)).toEqual(["flat"]);
  });
});
