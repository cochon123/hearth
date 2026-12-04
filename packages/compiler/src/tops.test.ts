/**
 * What the roof adds over the walls under its gable ends (crowns). A wall stops at the plate whatever the roof is; the gable of a wall, and the crown of a corner between walls, are
 * products of the roof (key `roof/<id>`): the gable ends of the slice house rise to its roof, with the corners between them; walls under the eaves, inside walls, walls with a height of
 * their own and walls under a hip add nothing.
 */
import { describe, expect, it } from "vitest";
import { commit, invalidated } from "@hearth/model";
import { changedKeys, compile, cutStorey } from "./index";
import { roofHeightAt } from "./tops";
import { loadHouse } from "./houses";
import { realHouses } from "../scripts/real-houses";

const AT = "2026-11-12T10:00:00.000Z";

function pointIn(p: { x: number; y: number }, ring: readonly { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const c = ring[j]!;
    if (a.y > p.y !== c.y > p.y && p.x < ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

describe("walls under a gable end", () => {
  const b = compile(loadHouse("slice").head);
  const upper = b.walls.filter((w) => w.storey === "s_upper");
  const gables = b.crowns.filter((c) => c.kind === "wall");

  it("a wall's solid does not depend on the roof: every wall stops at the plate, the roof's gable ends are products of the roof", () => {
    for (const w of upper) expect(w.z1).toBe(54000);
    for (const c of b.crowns) expect(c.key).toBe("roof/roof_main");
    expect(b.crowns.every((c) => c.source.includes("roofs/roof_main"))).toBe(true);
  });

  it("the two gable ends rise to the roof, the sides and the inside walls add nothing", () => {
    // the east wall is two walls (the hall wall ends on it)
    expect(gables.map((c) => c.of).sort()).toEqual(["t03.wall.4", "u_ext_1", "u_ext_3"]);
    const w = gables.find((c) => c.of === "u_ext_3")!;
    // the plate is the storey's top: 5.4 m. The roof is 10.1 x 8.1 m, 50 %, so its ridge is 2.025 m over the plate.
    expect(w.z0).toBe(54000);
    expect(w.z1).toBe(54000 + 20250);
    // up from 0.55 m off the eaves at the corner (275 over the plate), to the ridge in the middle of the 7 m wall, and down again
    expect(w.top).toEqual([{ s: 0, z: 54000 + 2750 }, { s: 35000, z: 54000 + 20250 }, { s: 70000, z: 54000 + 2750 }]);
    // over the wall's two faces the roof is the same (a gable's plane slopes along the wall, not across it)
    expect(w.faces!.left).toEqual(w.top);
    expect(w.faces!.right).toEqual(w.top);
    // the pieces of the east wall: the north one holds the ridge, the south one the slope down from it
    expect(gables.find((c) => c.of === "u_ext_1")!.z1).toBe(54000 + 20250);
    expect(gables.find((c) => c.of === "t03.wall.4")!.z1).toBeLessThan(54000 + 20250);
  });

  it("a plane cuts the gable where the roof is over it: at 3 m over the floor, nearly all of the wall's length; at 5 m, a part in the middle; at 7 m, none", () => {
    const at = (h: number) => cutStorey(b, "s_upper", h);
    const inside = (c: ReturnType<typeof cutStorey>, y: number) => c.cut.some((r) => pointIn({ x: 0, y }, r.outer) && !r.holes.some((h) => pointIn({ x: 0, y }, h)));
    const c30 = at(30000); // 5.7 m: the roof line is 5.675 m at the corner: just under, so only the middle stretch is cut
    expect(inside(c30, 35000)).toBe(true);
    expect(inside(c30, 100)).toBe(false);
    expect(inside(at(50000), 35000)).toBe(false); // 7.7 m: the ridge is at 7.425 m: nothing is cut
    const c27 = at(27500); // 50 mm over the plate: nearly the whole length
    expect(inside(c27, 100)).toBe(true);
    expect(inside(c27, 35000)).toBe(true);
  });

  it("a wall with a height of its own has no gable", () => {
    const r = commit(loadHouse("slice"), { id: "ht", at: AT, author: { person: "t" }, ops: [{ op: "wall.setHeight", id: "u_ext_3", height: 26000 }] } as never);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const nb = compile(r.history.head);
    expect(nb.crowns.some((c) => c.of === "u_ext_3")).toBe(false);
    expect(nb.walls.find((x) => x.wall === "u_ext_3")!.z1).toBe(27000 + 26000);
  });

  it("announces the roof below when a new floor covers its gable", () => {
    const slice = loadHouse("slice");
    const corners = [
      { x: -10000, y: 20000 },
      { x: 10000, y: 20000 },
      { x: 10000, y: 50000 },
      { x: -10000, y: 50000 },
    ];
    const walls = corners.map((at, i) => ({
      op: "wall.add", id: `attic_wall_${i}`, storey: "attic", type: slice.head.walls.u_ext_3!.type,
      a: { at }, b: { at: corners[(i + 1) % corners.length] },
    }));
    const r = commit(slice, {
      id: "attic", at: AT, author: { person: "t" }, ops: [
        { op: "datum.add", id: "attic_top", name: "Attic plate", elevation: 81000 },
        { op: "storey.add", id: "attic", name: "Attic", floor: slice.head.storeys.s_upper!.top, top: "attic_top" },
        ...walls.slice(0, 3),
      ],
    } as never);
    if (!r.ok) throw new Error(JSON.stringify(r.reasons));
    const before = r.history.head;
    const closed = commit(r.history, {
      id: "close_attic", at: AT, author: { person: "t" }, ops: walls.slice(3),
    } as never);
    if (!closed.ok) throw new Error(JSON.stringify(closed.reasons));
    const after = closed.history.head;
    const openBuilding = compile(before);
    const closedBuilding = compile(after);
    expect(openBuilding.crowns.some((c) => c.of === "u_ext_3")).toBe(true);
    expect(closedBuilding.crowns.some((c) => c.of === "u_ext_3")).toBe(false);
    expect(changedKeys(openBuilding, closedBuilding)).toContain("roof/roof_main");
    expect(invalidated(after, before, closed.entry.patch)).toContain("roof/roof_main");
  });

  it("walls under a hip roof have no gable, on every real house with one", () => {
    let hips = 0;
    for (const h of realHouses()) {
      const building = compile(h.doc);
      for (const roof of building.roofs.filter((r) => r.form === "hip" && r.gables.length === 0)) {
        hips++;
        expect(building.crowns.filter((c) => c.key === `roof/${roof.roof}`), h.label).toEqual([]);
      }
    }
    expect(hips).toBeGreaterThan(2);
  });

  it("a shed's side is higher over one face of the wall than over the other, by the pitch across its thickness", () => {
    const r = commit(loadHouse("slice"), { id: "shed2", at: AT, author: { person: "t" }, ops: [{ op: "roof.set", id: "roof_main", storey: "s_upper", form: "shed", pitch: 500, overhang: 4500 }] } as never);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const sb = compile(r.history.head);
    expect(sb.roofs[0]!.gables).toHaveLength(3);
    let found = 0;
    for (const g of sb.crowns.filter((c) => c.kind === "wall")) {
      const solid = sb.walls.find((w) => w.wall === g.of)!;
      for (let i = 0; i < g.faces!.left.length; i++) {
        const l = g.faces!.left[i]!.z;
        const rr = g.faces!.right[i]!.z;
        const c = g.top![i]!.z;
        for (const z of [l, rr, c]) expect(z).toBeGreaterThanOrEqual(g.z0);
        // each face is half the wall's thickness times the pitch off the centreline, when the roof slopes across the wall: 50 mm for a 200 mm wall at 50 %
        if (l !== rr) {
          found++;
          expect(Math.abs(l - c)).toBe(Math.abs(rr - c));
          expect(Math.abs(l - rr)).toBe(Math.round(solid.thickness * 0.5));
        }
      }
    }
    expect(found).toBeGreaterThan(0);
  });
});

describe("the corners under a gable end rise with it", () => {
  const b = compile(loadHouse("slice").head);
  const roof = b.roofs[0]!;
  const corners = b.crowns.filter((c) => c.kind === "corner");

  it("the crown where the hall wall ends on the gable wall stands to the roof, vertex by vertex", () => {
    const c = corners.find((k) => k.of === "u_hall1")!;
    expect(c.heights).toHaveLength(c.ring.length);
    c.ring.forEach((p, i) => expect(Math.abs(c.heights![i]! - roofHeightAt(roof, p)!), `vertex ${JSON.stringify(p)}`).toBeLessThanOrEqual(1));
    // the cap stands on the plate; the crown goes from there to the roof: its highest vertex is the one 50 mm north of the node (3.4 m from the south eave at 50 %), the node itself is 3.35 m
    expect(c.z0).toBe(54000);
    expect(c.z1).toBe(54000 + 17000);
    expect(roofHeightAt(roof, { x: 90000, y: 42000 })).toBe(54000 + 16750);
    // the gable wall's two pieces meet it: their tops at the node are the same height
    for (const id of ["u_ext_1", "t03.wall.4"]) expect(b.crowns.find((k) => k.of === id)!.z1).toBeGreaterThanOrEqual(54000 + 16750 - 1);
    expect(c.key).toBe("roof/roof_main");
  });

  it("every corner between walls that rise to the roof meets it; corners where only walls that stop at the plate meet have no crown (what is over them is the attic)", () => {
    const gableWalls = new Set(b.crowns.filter((k) => k.kind === "wall").map((k) => k.of));
    let rising = 0;
    for (const cap of b.joins.filter((j) => j.storey === "s_upper")) {
      const gabled = cap.walls.filter((w) => gableWalls.has(w)).length;
      const crown = corners.find((k) => k.of === cap.node);
      if (gabled >= 2) {
        rising++;
        expect(crown, cap.id).toBeDefined();
        crown!.ring.forEach((p, i) => expect(Math.abs(crown!.heights![i]! - roofHeightAt(roof, p)!), `${cap.id} ${JSON.stringify(p)}`).toBeLessThanOrEqual(1));
      } else if (gabled === 0) expect(crown, cap.id).toBeUndefined();
    }
    expect(rising).toBeGreaterThanOrEqual(1);
    // the junctions of the partitions with the plain walls: at the plate. The walls round them stop there.
    for (const id of ["u_hall0", "u_mid0", "u_mid1"]) expect(corners.find((k) => k.of === id), id).toBeUndefined();
  });

  it("a plane between the plate and the roof cuts the crown, and one over its top does not", () => {
    const c = corners.find((k) => k.of === "u_hall1")!;
    const node = { x: 90000, y: 42000 };
    const inside = (cut: ReturnType<typeof cutStorey>) => cut.cut.some((r) => pointIn(node, r.outer) && !r.holes.some((h) => pointIn(node, h)));
    // 1 000 mm over the plate (3.7 m over the upper floor), at the plate itself, and 50 mm under the roof at the node
    for (const z of [54000 + 1000, 54000, 54000 + 16750 - 50]) expect(inside(cutStorey(b, "s_upper", z - 27000)), `plane at ${z}`).toBe(true);
    expect(inside(cutStorey(b, "s_upper", c.z1 + 100 - 27000))).toBe(false);
    // and the cut round it has no hole: the gable wall's two pieces and the crown are one mass at that height
    const cut = cutStorey(b, "s_upper", 54000 + 1000 - 27000);
    expect(cut.cut.some((r) => pointIn({ x: 90000, y: 20000 }, r.outer) && pointIn({ x: 90000, y: 60000 }, r.outer))).toBe(true);
  });
});
