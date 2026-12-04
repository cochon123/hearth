/**
 * The compiler on real houses: the bench houses and the engine's fixtures, brought into the new model by the importer. What must hold on any house.
 */
import { describe, expect, it } from "vitest";
import { facesOf, netHoles, netOutline, spaceOfFace } from "@hearth/model";
import { clean, startAtLeast } from "./geom";
import { partitionError } from "./partition";
import { buildingDigest, canonicalText, compile, cutStorey, planDrawing } from "./index";
import { area2 } from "./geom";
import { realHouses } from "../scripts/real-houses";
import { loadDoc, SLICE_HOUSES } from "./houses";

const area = (r: readonly { x: number; y: number }[]) => Math.abs(area2(r)) / 2;
const houses = realHouses();

describe("real houses", () => {
  it("there are houses to try", () => {
    expect(houses.filter((h) => h.label.startsWith("bench:")).length).toBeGreaterThanOrEqual(8);
    expect(houses.reduce((n, h) => n + h.walls, 0)).toBeGreaterThan(500);
  });

  for (const h of houses) {
    it(`${h.label}: compiles twice to the same bytes, every product is whole, the cut closes up, and the plan draws`, () => {
      const a = compile(h.doc);
      expect(canonicalText(compile(h.doc))).toBe(canonicalText(a));
      expect(() => buildingDigest(a)).not.toThrow();
      // one solid for every wall that is not a soft line
      expect(a.walls.length).toBe(Object.values(h.doc.walls).filter((w) => w.role.kind !== "soft").length);
      for (const w of a.walls) {
        expect(w.footprint.length).toBeGreaterThanOrEqual(3);
        for (const p of w.pieces) expect(area(p.ring)).toBeGreaterThan(0);
      }
      // a floor under every room that is not a void's upper footprint, and every roof planned or said to be unresolved
      for (const s of a.storeys) {
        const here = a.rooms.filter((r) => r.storey === s.id && r.part === "own");
        if (here.length > 0) expect(a.floors.some((f) => f.storey === s.id)).toBe(true);
        // pieces do not overlap and leave no gap
        const z = s.floor + 5000;
        const parts =
          a.walls.filter((w) => w.storey === s.id).flatMap((w) => w.pieces.filter((p) => p.z0 <= z && z < p.z1).map((p) => area(p.ring))).reduce((n, x) => n + x, 0) +
          a.joins.filter((c) => c.storey === s.id && c.z0 <= z && z < c.z1).reduce((n, c) => n + area(c.ring), 0) +
          // a post the plane passes through is part of the cut (it stands apart, or against a wall: an overlap would show in the area)
          a.posts.filter((p) => p.z0 <= z && z < p.z1).reduce((n, p) => n + area(p.ring), 0);
        const cut = cutStorey(a, s.id, 5000);
        const whole = cut.cut.reduce((n, r) => n + area(r.outer) - r.holes.reduce((m, x) => m + area(x), 0), 0);
        if (parts > 0) expect(Math.abs(whole / parts - 1), `${s.id}`).toBeLessThan(1e-4);
        // a plan can be drawn of every storey, at any height
        expect(planDrawing(a, s.id).storey).toBe(s.id);
        expect(planDrawing(a, s.id, { height: 900, conventions: false }).storey).toBe(s.id);
      }
      for (const d of a.diagnostics) expect(["stair.unfit", "roof.unresolved", "roof.form-changed", "stair.unplaced", "stairwell.outside-floor", "join.squared", "wall.degenerate"]).toContain(d.code);
    });
  }
});

/** A ring as a polygon, whatever corner it starts at and whether it keeps the corners a wall runs straight through. */
const shape = (r: readonly { x: number; y: number }[]) => JSON.stringify(startAtLeast(clean(r)));

describe("the compiler and the model say the same rooms", () => {
  it("every room's outline and holes are the model's own clear outline (`netOutline`, `netHoles`): the same corners, to the tenth of a millimetre", () => {
    const docs = [...SLICE_HOUSES.map((n) => ({ label: n as string, doc: loadDoc(n) })), ...houses.map((h) => ({ label: h.label, doc: h.doc }))];
    let rooms = 0;
    for (const { label, doc } of docs) {
      const b = compile(doc);
      for (const s of b.storeys) {
        for (const f of facesOf(doc, s.id as never).faces) {
          const found = spaceOfFace(doc, f);
          const net = netOutline(doc, f);
          if (!found || !net) continue;
          const room = b.rooms.find((r) => r.space === found.space.id && r.part === (found.upper ? "upper" : "own"));
          expect(room, `${label} ${found.space.id}`).toBeTruthy();
          expect(shape(room!.ring), `${label} ${found.space.name}`).toBe(shape(net));
          expect(room!.holes.map(shape).sort(), `${label} ${found.space.name} holes`).toEqual((netHoles(doc, f) ?? []).map(shape).sort());
          rooms++;
        }
      }
    }
    expect(rooms).toBeGreaterThan(150);
  });

  it("the floor is exactly its parts: the rooms, the walls that bound them and the corners between, with no overlap and no gap, on every storey of every house", () => {
    for (const { label, doc } of [...SLICE_HOUSES.map((n) => ({ label: n as string, doc: loadDoc(n) })), ...houses.map((h) => ({ label: h.label, doc: h.doc }))]) {
      const err = partitionError(doc);
      for (const [storey, e] of err) {
        expect(e.error, `${label} ${storey}`).toBeLessThan(1e-9);
        expect(e.strayHoles, `${label} ${storey}: a hole in the floor that is no void`).toBe(0);
      }
    }
  });
});
