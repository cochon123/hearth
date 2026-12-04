import { describe, expect, it } from "vitest";
import { createNotASquareHouse } from "@/core/samples/not-a-square";
import { FROST_DEPTH_MM, deriveFoundation, minStripWidthMm, padSideMm } from "./foundation";
import { GROUND, UPPER, framedHouse, houseOf, post, rectPoly, roof, shell, wall, withElements, withoutBearingFlags } from "./test-fixtures";

describe("deriveFoundation", () => {
  it("puts a strip under every lowest-storey bearing wall, inside and out, with stable ids", () => {
    const plan = deriveFoundation(framedHouse());
    expect(plan.strips.map((s) => s.id).sort()).toEqual(
      ["fnd_strip_g_e", "fnd_strip_g_n", "fnd_strip_g_s", "fnd_strip_g_spine", "fnd_strip_g_w"],
    );
    expect(plan.strips.every((s) => s.levelId === GROUND)).toBe(true);
    const spine = plan.strips.find((s) => s.wallId === "g_spine")!;
    expect(spine.reason).toBe("bearing");
    expect(spine.a).toEqual({ x: 0, y: 3000 });
    expect(spine.b).toEqual({ x: 8000, y: 3000 });
  });

  it("does not depend on what the plan marks: required walls get footings too", () => {
    const stripped = deriveFoundation(withoutBearingFlags(framedHouse()));
    // The outside walls carry the floor and roof; the spine is needed to keep the floor span legal.
    expect(stripped.strips.map((s) => s.wallId).sort()).toEqual(["g_e", "g_n", "g_s", "g_spine", "g_w"]);
    expect(stripped.strips.every((s) => s.reason === "bearing")).toBe(true);
  });

  it("still puts a frost strip under an outside wall that carries nothing", () => {
    const plan = deriveFoundation(houseOf(shell(GROUND, "g", 5000, 4000, false), 1));
    expect(plan.strips).toHaveLength(4);
    expect(plan.strips.every((s) => s.reason === "perimeter")).toBe(true);
  });

  it("footings under the default house cover its internal bearing walls too", () => {
    const plan = deriveFoundation(createNotASquareHouse("2026-01-01T00:00:00.000Z"));
    const ids = new Set(plan.strips.map((s) => s.wallId));
    for (const id of ["gf_hall_east", "gf_dining_living", "gf_wing", "gf_ext_n"]) expect(ids.has(id)).toBe(true);
    expect(ids.has("up_wing")).toBe(false);
  });

  it("sizes strips from wall thickness and storeys carried", () => {
    const two = deriveFoundation(framedHouse());
    const outside = two.strips.find((s) => s.wallId === "g_n")!;
    expect(outside.storeysCarried).toBe(2);
    expect(outside.widthMm).toBe(500);
    const one = deriveFoundation(houseOf([...shell(GROUND, "g", 5000, 4000), roof("r", GROUND, rectPoly(0, 0, 5000, 4000))], 1));
    expect(one.strips[0]!.storeysCarried).toBe(1);
    expect(one.strips[0]!.widthMm).toBe(500);
    expect(minStripWidthMm(1)).toBe(400);
    expect(minStripWidthMm(3)).toBe(600);
    // A thick wall governs: 350 + 2 x 150 = 650.
    const thick = houseOf([wall("t", GROUND, { x: 0, y: 0 }, { x: 4000, y: 0 }, "external", true, 350)], 1);
    expect(deriveFoundation(thick).strips[0]!.widthMm).toBe(650);
  });

  it("sets depth from the climate's frost depth", () => {
    for (const climate of ["cold", "mixed", "hot-humid", "hot-dry"] as const) {
      const plan = deriveFoundation(houseOf(shell(GROUND, "g", 5000, 4000), 1, climate));
      expect(plan.frostDepthMm).toBe(FROST_DEPTH_MM[climate]);
      expect(plan.strips.every((s) => s.depthBelowGradeMm === FROST_DEPTH_MM[climate])).toBe(true);
    }
    expect(FROST_DEPTH_MM.cold).toBeGreaterThan(FROST_DEPTH_MM.mixed);
    expect(FROST_DEPTH_MM["hot-humid"]).toBeGreaterThanOrEqual(450);
  });

  it("puts a pad under every lowest-storey post and none under upper posts", () => {
    const model = withElements(
      framedHouse(),
      post("p_low", GROUND, { x: 4000, y: 1500 }, 140),
      post("p_up", UPPER, { x: 4000, y: 1500 }, 140),
    );
    const plan = deriveFoundation(model);
    expect(plan.pads.map((p) => p.id)).toEqual(["fnd_pad_p_low"]);
    const pad = plan.pads[0]!;
    expect(pad.position).toEqual({ x: 4000, y: 1500 });
    expect(pad.sideMm).toBe(padSideMm(2, 140));
    expect(pad.sideMm).toBeGreaterThanOrEqual(140 + 300);
  });

  it("makes bigger pads for more storeys", () => {
    expect(padSideMm(2, 140)).toBeGreaterThan(padSideMm(1, 140));
    expect(padSideMm(3, 140)).toBeGreaterThan(padSideMm(2, 140));
    // A very wide post still sits inside its pad with 150 mm around it.
    expect(padSideMm(1, 800)).toBe(1100);
  });

  it("spreads footings wider on soft ground and sizes them for the soil", () => {
    expect(minStripWidthMm(1, 75)).toBe(550);
    expect(minStripWidthMm(1, 200)).toBe(400);
    expect(padSideMm(2, 140, 75)).toBeGreaterThan(padSideMm(2, 140));
    expect(padSideMm(2, 140, 300)).toBeLessThanOrEqual(padSideMm(2, 140));
    const house = framedHouse();
    const onClay = deriveFoundation({ ...house, settings: { ...house.settings, site: { soil: "clay" } } });
    const firm = deriveFoundation(house);
    expect(onClay.soil).toBe("clay");
    expect(onClay.bearingKPa).toBe(75);
    expect(firm.soil).toBe("unknown");
    const wall = (plan: typeof firm) => plan.strips.find((s) => s.wallId === "g_n")!.widthMm;
    expect(wall(onClay)).toBeGreaterThan(wall(firm));
  });

  it("takes footings below a floor that is itself underground", () => {
    const house = houseOf(shell(GROUND, "g", 5000, 4000), 1, "mixed");
    const sunk = { ...house, levels: house.levels.map((l) => ({ ...l, elevationMm: -2600 })) };
    expect(deriveFoundation(sunk).frostDepthMm).toBe(2900);
  });

  it("is empty for an empty house", () => {
    expect(deriveFoundation(houseOf([], 1))).toMatchObject({ strips: [], pads: [] });
  });
});
