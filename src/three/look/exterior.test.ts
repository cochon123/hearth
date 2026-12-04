import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { exteriorFaces, roofCoverings } from "./exterior";

const house = (name: string) => JSON.parse(readFileSync(name === "willow" ? "tools/yardstick/houses/willow.json" : `tools/visual-bench/houses/${name}.json`, "utf8"));

describe("the outside of a house", () => {
  it("finds the outdoor face of every outside wall, and what it is clad in", () => {
    const model = house("willow");
    const faces = exteriorFaces(model);
    expect([...faces.keys()].sort()).toEqual(["gf_ext_e", "gf_ext_n", "gf_ext_s", "gf_ext_w", "l1_ext_e", "l1_ext_n", "l1_ext_s", "l1_ext_w"]);
    for (const face of faces.values()) expect(face.key.look).toBe("render-smooth");
  });

  it("reads the cladding from the envelope: brick and timber show as such", () => {
    expect([...exteriorFaces(house("willow-brick")).values()].every((face) => face.key.look === "brick-buff")).toBe(true);
    expect([...exteriorFaces(house("willow-timber")).values()].every((face) => face.key.look === "timber-horizontal")).toBe(true);
  });

  it("the outdoor face points away from the rooms", () => {
    const model = house("willow");
    const wall = model.elements.gf_ext_s;
    const face = exteriorFaces(model).get("gf_ext_s")!;
    // The southern wall of the ground floor runs along the bottom of the plan: outdoors is further down the plan.
    const roomsCentreY = 4250;
    const wallY = (wall.a.y + wall.b.y) / 2;
    expect(Math.sign(face.normal.y)).toBe(Math.sign(wallY - roomsCentreY));
  });

  it("covers every roof", () => {
    const model = house("willow");
    const coverings = roofCoverings(model);
    expect(coverings.size).toBeGreaterThan(0);
  });
});
