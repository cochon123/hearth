/** The structure findings that no house drawn the old way can reach (the importer will not make the building they need), asked of the check directly: a building of the framed house with one measurement of its structure product changed. */
import { describe, expect, it } from "vitest";
import { framedHouse } from "@/core/structure/test-fixtures";
import { buildingOfDoc, checkStructure, sourceOf } from "./index";

const base = () => buildingOfDoc(sourceOf({ ...framedHouse() })!.doc);
const ask = (change: (s: ReturnType<typeof base>["structure"]) => Partial<ReturnType<typeof base>["structure"]>) => {
  const b = base();
  return checkStructure({ ...b, structure: { ...b.structure, ...change(b.structure) } });
};
const fact = (id: string) => ({ id: `structure/${id}`, source: [] as string[] });

describe("structure findings of the building", () => {
  it("finds nothing wrong in the framed house", () => {
    expect(checkStructure(base())).toEqual([]);
  });

  it("flags a roof edge with nothing under it", () => {
    const issues = ask(() => ({ roofEdges: [{ ...fact("roof-edge/roof/0"), roof: "roof/0", storey: "lvl_u", ok: false, unsupported: 21000, at: { x: 0, y: 0 } }] }));
    const hit = issues.find((i) => i.id === "struct.roof.support.edge.roof");
    expect(hit?.severity).toBe("error");
    expect(hit?.message).toMatch(/floats/);
    expect(hit?.message).toContain("2.10 m");
  });

  it("flags a stairwell edge longer than the joist limit with nothing under it", () => {
    const issues = ask(() => ({ openings: [{ ...fact("opening/x/opening/stair"), source: ["stair"], storey: "lvl_u", supportStorey: "lvl_g", ring: [], edges: [{ a: { x: 0, y: 0 }, b: { x: 52000, y: 0 }, length: 52000, unsupported: 52000, unsupportedAt: { x: 26000, y: 0 } }], unsupportedEdges: [0] }] }));
    const hit = issues.find((i) => i.code === "struct.stair.opening");
    expect(hit?.severity).toBe("error");
    expect(hit?.message).toMatch(/nothing under it/);
    expect(hit?.message).toContain("5.20 m");
  });

  it("flags an upper wall over nothing, and a post with no support below", () => {
    const issues = ask((s) => {
      const wall = s.bearing.find((v) => v.storey === "lvl_u")!.wall;
      return {
        loadPaths: [
          { ...fact("loadpath/wall/w"), element: wall, kind: "wall", storey: "lvl_u", unsupported: 30000, length: 60000, nothingBelow: false, supported: false },
          { ...fact("loadpath/post/p"), element: "pp", kind: "post", storey: "lvl_u", unsupported: 12000, length: 0, nothingBelow: false, supported: false },
        ],
      };
    });
    expect(issues.filter((i) => i.code === "struct.loadpath.wall")).toHaveLength(1);
    expect(issues.find((i) => i.code === "struct.loadpath.wall")?.message).toContain("3.00 m");
    expect(issues.find((i) => i.id === "struct.loadpath.post.pp")?.severity).toBe("error");
  });

  it("states what a short bearing seat, a shallow header and a header above the wall each say", () => {
    const b = base();
    const wall = b.walls.find((w) => w.openings.length > 0 && b.structure.bearing.some((v) => v.wall === w.wall))!;
    const opening = wall.openings[0]!;
    const lintel = { ...fact(`lintel/${opening.id}`), opening: opening.id, wall: wall.wall, storey: wall.storey, tag: "H1", a: { x: 0, y: 0 }, b: { x: 30000, y: 0 }, width: 24000, required: true, material: "timber" as const, depth: 900, bearing: 400, minimumDepth: 2400, measuredBearing: { a: 200, b: 400 }, z0: 21000, z1: wall.z1 + 10 };
    const issues = checkStructure({ ...b, structure: { ...b.structure, lintels: [lintel] } });
    const hit = issues.find((i) => i.id === `struct.wall.lintel.${opening.id}`);
    expect(hit?.message).toContain("too shallow");
    expect(hit?.message).toContain("bears 40 mm");
    expect(hit?.message).toContain("the wall ends before the header can bear on it");
    expect(hit?.message).toContain("above the top of the wall");
  });
});
