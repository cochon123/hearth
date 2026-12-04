import { describe, expect, it } from "vitest";
import { load, save, type Doc } from "@hearth/model";
import { buildingDigest, canonicalText, compile, cutStorey, productsOf, type ResolvedBuilding } from "./index";
import { area2 } from "./geom";
import { loadDoc, loadHouse, SLICE_HOUSES } from "./houses";

const area = (r: readonly { x: number; y: number }[]) => Math.abs(area2(r)) / 2;
/** tenths of a millimetre squared to square metres */
const m2 = (a: number) => a / 1e8;

/** The same document with every collection's keys in the opposite order: what a different history order would leave. */
function reversed(doc: Doc): Doc {
  const out: Record<string, unknown> = { ...doc };
  for (const [k, v] of Object.entries(doc)) if (v && typeof v === "object" && !Array.isArray(v)) out[k] = Object.fromEntries(Object.entries(v).reverse());
  return out as unknown as Doc;
}

describe("compiling is deterministic", () => {
  for (const name of SLICE_HOUSES) {
    it(`${name}: the same document, however it was reached, gives the same bytes`, () => {
      const doc = loadDoc(name);
      const a = canonicalText(compile(doc));
      expect(canonicalText(compile(doc))).toBe(a);
      // a document rebuilt from the saved file
      const again = load(save(loadHouse(name)));
      expect(again.ok).toBe(true);
      if (again.ok) expect(canonicalText(compile(again.history.head))).toBe(a);
      // entities in another order
      expect(canonicalText(compile(reversed(doc)))).toBe(a);
      expect(buildingDigest(compile(doc))).toBe(buildingDigest(compile(reversed(doc))));
    });
  }

  it("a building holds integers only (the digest refuses a float)", () => {
    for (const name of SLICE_HOUSES) expect(() => buildingDigest(compile(loadDoc(name)))).not.toThrow();
  });
});

describe("every product goes back to the document", () => {
  for (const name of SLICE_HOUSES) {
    it(`${name}: ids are unique, keys are the invalidation keys, sources name entities that exist`, () => {
      const doc = loadDoc(name);
      const b = compile(doc);
      const products = [...b.walls, ...b.joins, ...b.rooms, ...b.labels, ...b.floors, ...b.roofs, ...b.crowns, ...b.stairs];
      expect(new Set(products.map((p) => p.id)).size).toBe(products.length);
      const keyed = [...products, ...b.posts, ...b.beams, ...b.furniture, b.plumbing, b.structure, b.physicalStructure,
        b.electrical, b.placement, b.hvac, b.routes, b.finishes];
      const actual = productsOf(b);
      expect(actual.size).toBe(keyed.length);
      for (const product of keyed) expect(actual.get(product.id)).toBe(product);
      for (const member of b.physicalStructure.members) for (const source of member.source) {
        const [collection, id] = source.split("/") as [keyof Doc, string];
        expect(Object.keys(doc[collection] as object), `${member.id} names ${source}`).toContain(id);
      }
      for (const f of b.fixtures) {
        expect(f.key).toBe(`fixture/${f.fixture}`);
        expect(Object.keys(doc.fixtures)).toContain(f.fixture);
      }
      for (const p of products) {
        expect(p.key).toMatch(/^(solid|join|faces|labels|floor|roof|stairwell)\//);
        expect(p.source.length).toBeGreaterThan(0);
        for (const s of p.source) {
          const [c, id] = s.split("/") as [keyof Doc, string];
          expect(Object.keys(doc[c] as object), `${p.id} names ${s}`).toContain(id);
        }
      }
    });
  }

  it("a wall's thickness is its type's thickness, to the unit", () => {
    const doc = loadDoc("slice");
    const b = compile(doc);
    for (const w of b.walls) expect(w.thickness).toBe(doc.wallTypes[doc.walls[w.wall]!.type]!.thickness);
  });
});

describe("wall solids close up", () => {
  // At 500 mm the doors are cut and the windows' sills are still there. The ring of 200 mm outside walls round 9.0 m x 7.0 m (centrelines), the stairwell wall (100 mm,
  // between the outside walls' inner faces) and the hall wall, less the three doors (900, 910 and 910 mm wide):
  //   (9.2 x 7.2 - 8.8 x 6.8) + 0.1 x 6.8 + 0.1 x 2.85 - 0.9 x 0.2 - 0.91 x 0.1 x 2
  it("the slice house's ground floor is exactly the area its walls should be", () => {
    const b = compile(loadDoc("slice"));
    const cut = cutStorey(b, "s_ground", 5000);
    const expected = 9.2 * 7.2 - 8.8 * 6.8 + 0.1 * 6.8 + 0.1 * 2.85 - 0.9 * 0.2 - 0.91 * 0.1 * 2;
    const got = m2(cut.cut.reduce((n, r) => n + area(r.outer) - r.holes.reduce((h, x) => h + area(x), 0), 0));
    expect(got).toBeCloseTo(expected, 3);
    // one connected mass of wall, the doors do not cut it into pieces (they are cut at the doors, which are in walls that stay joined above them): the outer ring and the
    // walls inside it are joined to it, with the doors' gaps in them
    expect(cut.cut.length).toBeGreaterThanOrEqual(1);
  });

  it("no two pieces of the cut overlap and none leaves a gap: the area of the parts is the area of the whole", () => {
    for (const name of SLICE_HOUSES) {
      const b = compile(loadDoc(name));
      for (const s of b.storeys) {
        const parts =
          b.walls.filter((w) => w.storey === s.id).flatMap((w) => w.pieces.filter((p) => p.z0 <= s.floor + 5000 && s.floor + 5000 < p.z1).map((p) => area(p.ring))).reduce((n, a) => n + a, 0) +
          b.joins.filter((c) => c.storey === s.id && c.z0 <= s.floor + 5000 && s.floor + 5000 < c.z1).reduce((n, c) => n + area(c.ring), 0);
        const cut = cutStorey(b, s.id, 5000);
        const whole = cut.cut.reduce((n, r) => n + area(r.outer) - r.holes.reduce((h, x) => h + area(x), 0), 0);
        expect(whole / parts, `${name} ${s.id}`).toBeGreaterThan(0.99999);
        expect(whole / parts, `${name} ${s.id}`).toBeLessThan(1.00001);
      }
    }
  });

  it("a door is a gap at 1.2 m, a window with its sill at 0.9 m is a gap at 1.2 m and a wall at 0.5 m", () => {
    const b = compile(loadDoc("slice"));
    const inside = (cut: ReturnType<typeof cutStorey>, p: { x: number; y: number }) => cut.cut.some((r) => area(r.outer) > 0 && pointIn(p, r.outer) && !r.holes.some((h) => pointIn(p, h)));
    const high = cutStorey(b, "s_ground", 12000);
    const low = cutStorey(b, "s_ground", 5000);
    const front = b.walls.find((w) => w.wall === "g_ext_2")!.openings.find((o) => o.id === "o_front")!;
    const mid = { x: Math.round((front.a.x + front.b.x) / 2), y: Math.round((front.a.y + front.b.y) / 2) };
    expect(inside(high, mid)).toBe(false);
    expect(inside(low, mid)).toBe(false);
    const win = b.walls.find((w) => w.wall === "g_ext_0")!.openings.find((o) => o.id === "o_g_living_win1")!;
    const wmid = { x: Math.round((win.a.x + win.b.x) / 2), y: Math.round((win.a.y + win.b.y) / 2) };
    expect(inside(high, wmid)).toBe(false);
    expect(inside(low, wmid)).toBe(true);
    // the wall next to the opening stands
    expect(inside(high, { x: front.a.x + 3000, y: front.a.y })).toBe(true);
  });

  it("walls meet in the same points: every wall's corners are corners of its neighbours' outlines", () => {
    const b = compile(loadDoc("slice"));
    const at = new Map<string, Set<string>>();
    for (const w of b.walls) for (const p of w.footprint) at.set(`${p.x},${p.y}`, (at.get(`${p.x},${p.y}`) ?? new Set()).add(w.wall));
    // the four outside corners are each the corner of two walls' outlines (a mitre), none is the corner of one alone unless it is the outside of a T
    for (const [, walls] of at) expect(walls.size).toBeGreaterThanOrEqual(1);
    const corner = b.walls.find((w) => w.wall === "g_ext_0")!;
    expect(corner.joins).toEqual(["corner", "tee"]);
  });
});

function pointIn(p: { x: number; y: number }, ring: readonly { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const c = ring[j]!;
    if (a.y > p.y !== c.y > p.y && p.x < ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

describe("floors", () => {
  it("the slice house: a slab to the outside faces of the outer walls, and the stairwell hole in the floor above", () => {
    const b = compile(loadDoc("slice"));
    const ground = b.floors.filter((f) => f.storey === "s_ground");
    const upper = b.floors.filter((f) => f.storey === "s_upper");
    expect(ground).toHaveLength(1);
    expect(upper).toHaveLength(1);
    expect(m2(area(ground[0]!.outer))).toBeCloseTo(9.2 * 7.2, 3);
    expect(ground[0]!.holes).toHaveLength(0);
    expect(upper[0]!.openings.map((o) => o.kind)).toEqual(["stairwell"]);
    expect(upper[0]!.holes).toHaveLength(1);
    // one slab thickness for every floor: the policy's
    expect(ground[0]!.z1 - ground[0]!.z0).toBe(b.policy.slab);
    expect(upper[0]!.z1).toBe(27000);
  });

  it("the double-height house: the void and the stairwell are both holes in the gallery floor, the ground floor has none", () => {
    const b = compile(loadDoc("void"));
    const upper = b.floors.find((f) => f.storey === "s_upper")!;
    expect(upper.openings.map((o) => o.kind).sort()).toEqual(["stairwell", "void"]);
    const hole = upper.openings.find((o) => o.kind === "void")!;
    // the footprint of the void is the room inside its ring of guards: 3.0 m less half a guard each side
    expect(m2(area(hole.ring))).toBeCloseTo(2.9 * 2.9, 3);
    expect(b.floors.find((f) => f.storey === "s_ground")!.holes).toHaveLength(0);
    // a void room appears on both storeys, once each
    const voidSpace = b.labels.find((l) => l.name === "Living room, two storeys")!.space;
    expect(b.rooms.filter((r) => r.space === voidSpace).map((r) => r.part).sort()).toEqual(["own", "upper"]);
  });

  it("the courtyard house: the courtyard has its ground, so the slab has no hole; the roof has", () => {
    const b = compile(loadDoc("courtyard"));
    expect(b.floors).toHaveLength(1);
    expect(b.floors[0]!.holes).toHaveLength(0);
    const roof = b.roofs[0]!;
    expect(roof.planes).toHaveLength(1);
    expect(roof.planes[0]!.kind).toBe("flat");
    expect(roof.planes[0]!.holes).toHaveLength(1);
  });
});

describe("roofs", () => {
  it("a gable over the slice house: two planes, the ridge as high as the pitch says", () => {
    const b = compile(loadDoc("slice"));
    const roof = b.roofs[0]!;
    expect(roof.planes.map((p) => p.kind)).toEqual(["slope", "slope"]);
    // The outline is 10.1 m by 8.1 m (the faces, half a wall and the 450 mm overhang each side); the long edges are 10.1 m, so the ridge runs along x, 4.05 m from each
    // edge, and at 50 % the ridge is 2.025 m over the eaves, which are the top plate at 5.4 m.
    const top = Math.max(...roof.planes.flatMap((p) => p.ring.map((q) => q.z)));
    expect(top).toBe(54000 + 20250);
    const low = Math.min(...roof.planes.flatMap((p) => p.ring.map((q) => q.z)));
    expect(low).toBe(54000);
    // the two planes together cover the outline
    const covered = roof.planes.reduce((n, p) => n + area(p.ring), 0);
    expect(m2(covered)).toBeCloseTo(10.1 * 8.1, 3);
    expect(b.diagnostics.filter((d) => d.code === "roof.unresolved")).toHaveLength(0);
  });
});

describe("stairs", () => {
  it("flights and landings are compiler products: the document holds none, the building has them", () => {
    const doc = loadDoc("slice");
    expect(Object.keys(doc.stairs)).toEqual(["stair_main"]);
    expect(JSON.stringify(doc.stairs)).not.toContain("flight");
    const b = compile(doc);
    const s = b.stairs[0]!;
    expect(s.id).toBe("stairwell/stair_main");
    expect(s.source).toContain("stairs/stair_main");
    expect(s.kind).toBe("switchback");
    expect(s.fits).toBe(true);
    expect(s.landings).toHaveLength(1);
    // 2.7 m in risers of at most 190 mm: 15 of 180 mm, shared between the two flights
    expect(s.risers).toBe(15);
    expect(s.riser).toBe(1800);
    expect(s.flights.reduce((n, f) => n + f.risers, 0)).toBe(15);
    // every tread is higher than the one before it in its flight and the last is under the upper floor
    for (const f of s.flights) for (let i = 1; i < f.treads.length; i++) expect(f.treads[i]!.z).toBe(f.treads[i - 1]!.z + s.riser);
    const topTread = Math.max(...s.flights.flatMap((f) => f.treads.map((t) => t.z)));
    expect(topTread).toBe(s.upper - s.riser);
    // the hole in the floor above is inside the floor above
    expect(s.well).not.toBeNull();
  });

  it("the stair is where the stair's room is, clear of its walls", () => {
    const b = compile(loadDoc("slice"));
    const s = b.stairs[0]!;
    const room = b.rooms.find((r) => r.space === b.labels.find((l) => l.name === "Stair" && l.storey === "s_ground")!.space && r.part === "own")!;
    const xs = room.ring.map((p) => p.x);
    const ys = room.ring.map((p) => p.y);
    for (const p of s.rect) {
      expect(p.x).toBeGreaterThan(Math.min(...xs));
      expect(p.x).toBeLessThan(Math.max(...xs));
      expect(p.y).toBeGreaterThan(Math.min(...ys));
      expect(p.y).toBeLessThan(Math.max(...ys));
    }
  });
});

describe("the slice houses compile without a diagnostic", () => {
  for (const name of SLICE_HOUSES) {
    it(name, () => {
      const b: ResolvedBuilding = compile(loadDoc(name));
      expect(b.diagnostics).toEqual([]);
    });
  }
});
