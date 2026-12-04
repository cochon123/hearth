import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import type { HouseSettings } from "@/core/model/settings";
import { rectangularLot } from "@/core/site";
import { validateArchitecture } from "./helpers";

/** The envelope and site findings of a house: the part of the architecture check that reads the house record and the outside walls. */
const validateEnvelope = (model: HouseModel) => validateArchitecture(model).filter((i) => (i.code ?? "").startsWith("arch.envelope.") && i.code !== "arch.envelope.uncovered");
const validateSite = (model: HouseModel) => validateArchitecture(model).filter((i) => (i.code ?? "").startsWith("arch.site."));

/** A 10 x 8 m box of outside walls. */
function box(thicknessMm = 200, settings: HouseSettings = {}): HouseModel {
  const house = createEmptyHouse();
  const levelId = house.levels[0]!.id;
  const corners = [
    { x: 0, y: 0 },
    { x: 10000, y: 0 },
    { x: 10000, y: 8000 },
    { x: 0, y: 8000 },
  ];
  const elements: HouseModel["elements"] = {};
  corners.forEach((a, i) => {
    const id = `w${i}`;
    elements[id] = {
      id,
      kind: "wall",
      systemId: "architecture",
      levelId,
      a,
      b: corners[(i + 1) % 4]!,
      thicknessMm,
      heightMm: 2700,
      isLoadBearing: true,
      wallRole: "external",
    };
  });
  return { ...house, elements, settings: { ...house.settings, ...settings } };
}

describe("envelope checks", () => {
  it("stays quiet on a house whose build-ups were sized for its climate", () => {
    expect(validateEnvelope(box(200, { climate: "mixed" }))).toEqual([]);
  });

  it("flags a bare block wall as losing too much heat", () => {
    const issues = validateEnvelope(
      box(200, { envelope: { wall: { layers: [{ material: "concrete-block", thicknessMm: 190 }] } } }),
    );
    expect(issues.map((i) => i.code)).toContain("arch.envelope.wall.u");
  });

  it("flags insulation with no vapour barrier in a cold climate", () => {
    const issues = validateEnvelope(
      box(300, {
        climate: "cold",
        envelope: { wall: { layers: [{ material: "gypsum-board", thicknessMm: 13 }, { material: "mineral-wool", thicknessMm: 240 }] } },
      }),
    );
    expect(issues.map((i) => i.code)).toContain("arch.envelope.vapour");
  });

  it("offers to thicken outside walls drawn thinner than their build-up", () => {
    const issues = validateEnvelope(box(150, { climate: "cold" })).filter((i) => i.code === "arch.envelope.wall.thin");
    expect(issues).toHaveLength(4);
    const fix = issues[0]!.fix as { type: string; payload: { patch: { thicknessMm: number } } };
    expect(fix.type).toBe("element.update");
    expect(fix.payload.patch.thicknessMm).toBeGreaterThan(150);
  });
});

describe("site checks", () => {
  const footprint = { minX: 0, minY: 0, maxX: 10000, maxY: 8000 };

  it("says nothing until there is a lot", () => {
    expect(validateSite(box())).toEqual([]);
  });

  it("accepts a house inside its setbacks", () => {
    const lot = rectangularLot(footprint, 20000, 30000);
    expect(validateSite(box(200, { site: { ...lot } }))).toEqual([]);
  });

  it("stops a house that runs past the lot lines", () => {
    const lot = rectangularLot(footprint, 6000, 30000);
    const issues = validateSite(box(200, { site: { ...lot } }));
    expect(issues.find((i) => i.code === "arch.site.outside")?.severity).toBe("error");
  });

  it("warns when the house sits inside a setback", () => {
    const lot = rectangularLot(footprint, 11000, 30000);
    const issues = validateSite(box(200, { site: { ...lot } }));
    expect(issues.map((i) => i.code)).toEqual(["arch.site.setback"]);
    expect(issues[0]!.message).toMatch(/side/);
  });

  it("warns about made ground even without a lot", () => {
    expect(validateSite(box(200, { site: { soil: "fill" } })).map((i) => i.code)).toEqual(["arch.site.soil.fill"]);
  });
});
