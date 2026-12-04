/** Regression tests from the review of #173: a finish on any piece of a straight wall is judged, and an open courtyard is open air, not an interior room. */
import { describe, expect, it } from "vitest";
import { checkFinishes } from "@hearth/checks";
import type { Doc } from "@hearth/model";
import { compileFull } from "./compile";
import { grid } from "./testing";

const docGrid = (n = 2): Doc => structuredClone(grid(n, false).head);

describe("review of the finishes port", () => {
  it("judges an interior paint on the outside face of a later piece of a straight wall", () => {
    const doc = docGrid();
    doc.walls.h1_0!.finishes = { left: { material: "paint-matte" }, right: { material: "paint-matte" } } as never;
    const building = compileFull(doc).building;
    expect(building.outside).toContain("h1_0");
    // the finish is the piece's own, and is a chosen finish of the wall's run, in the run's direction
    const chosen = building.finishes.chosen.filter((f) => f.piece === "h1_0");
    expect(chosen).toHaveLength(2);
    expect(chosen[0]).toMatchObject({ of: "walls", material: "paint-matte" });
    const codes = checkFinishes(building).map((i) => i.code);
    // painted matte on a face: wrong on the outside face, wrong for an outside face's placement
    // one of the two faces of an outside wall is the outside
    expect(codes).toContain("finishes.wall.exterior");
    expect(codes).toContain("finishes.placement");
  });

  it("says a finish on each piece of a run once, in the run's name", () => {
    const doc = docGrid();
    for (const w of Object.values(doc.walls)) if (w.id.startsWith("h1_")) w.finishes = { right: { material: "paint-matte" } } as never;
    const issues = checkFinishes(compileFull(doc).building).filter((i) => i.code === "finishes.wall.exterior");
    expect(new Set(issues.map((i) => i.id)).size).toBe(issues.length);
  });

  it("calls the wall facing an open courtyard an outside wall, and interior paint on it is wrong", () => {
    const doc = docGrid();
    const courtyard = Object.values(doc.spaces).find((s) => s.anchor.x < 40000 && s.anchor.y < 40000)!;
    Object.assign(courtyard, { use: "outdoor", intent: "open-to-sky" });
    doc.roofs.roof!.spaces = doc.roofs.roof!.spaces.filter((id) => id !== courtyard.id);
    // the wall between the courtyard and its neighbour, painted on both faces: the face toward the courtyard is open air
    doc.walls.v1_0!.finishes = { left: { material: "paint-matte" }, right: { material: "paint-matte" } } as never;
    const building = compileFull(doc).building;
    expect(building.outside).toContain("v1_0");
    const faces = building.finishes.faces.filter((f) => f.wall === "v1_0");
    expect(faces.map((f) => f.room).sort()).toEqual(["grid0.space.3", null]);
    expect(faces.find((f) => f.room === null)).toMatchObject({ external: true });
    expect(checkFinishes(building).filter((i) => i.code === "finishes.wall.exterior")).toHaveLength(1);
  });
});
