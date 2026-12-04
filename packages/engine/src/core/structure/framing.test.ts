import { describe, expect, it } from "vitest";
import { createNotASquareHouse } from "@/core/samples/not-a-square";
import {
  analyzeFraming,
  floorSpans,
  lateralBracing,
  requiredBearing,
  roofEdgeSupport,
  roofSpans,
  stairOpenings,
  storeysAbove,
} from "./framing";
import {
  GROUND, UPPER, beam, doorOn, framedHouse, houseOf, post, rectPoly, roof, room, shell, wall, windowOn,
  withElements, withoutBearingFlags,
} from "./test-fixtures";

const reasons = (model: Parameters<typeof requiredBearing>[0]) =>
  Object.fromEntries(requiredBearing(model).map((r) => [r.wallId, r.reason]));

describe("requiredBearing", () => {
  it("requires every outside wall of a level with a floor or roof above, whatever the flags say", () => {
    const stripped = withoutBearingFlags(framedHouse());
    const found = reasons(stripped);
    for (const id of ["g_n", "g_e", "g_s", "g_w", "u_n", "u_e", "u_s", "u_w"]) expect(found[id]).toBe("external");
  });

  it("requires the wall directly under an upper bearing wall", () => {
    const model = withoutBearingFlags(framedHouse());
    const upper = { ...model.elements["u_spine"]!, isLoadBearing: true };
    const found = reasons({ ...model, elements: { ...model.elements, u_spine: upper } });
    expect(found["g_spine"]).toBe("stacked");
  });

  it("requires the wall under an upper post", () => {
    const model = houseOf([
      ...shell(GROUND, "g", 6000, 4000, false),
      wall("g_part", GROUND, { x: 0, y: 2000 }, { x: 6000, y: 2000 }, "partition", false),
      ...shell(UPPER, "u", 6000, 4000, false),
      post("u_post", UPPER, { x: 3000, y: 2000 }),
      roof("r", UPPER, rectPoly(0, 0, 6000, 4000)),
    ]);
    expect(reasons(model)["g_part"]).toBe("stacked");
  });

  it("does not require outside walls of a single storey without a roof", () => {
    expect(requiredBearing(houseOf(shell(GROUND, "g", 5000, 4000, false), 1))).toEqual([]);
  });

  it("requires the outside walls of a single storey once it has a roof", () => {
    const model = houseOf([...shell(GROUND, "g", 5000, 4000, false), roof("r", GROUND, rectPoly(0, 0, 5000, 4000))], 1);
    expect(requiredBearing(model)).toHaveLength(4);
  });

  it("promotes an inside wall to bearing when that keeps the floor span legal", () => {
    const w = 8000;
    const d = 6000;
    const model = houseOf([
      ...shell(GROUND, "g", w, d),
      wall("g_part", GROUND, { x: 0, y: 3000 }, { x: w, y: 3000 }, "partition", false),
      wall("g_short", GROUND, { x: 1000, y: 0 }, { x: 1000, y: 800 }, "partition", false),
      room("g_a", GROUND, "living", 100, 100, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("r", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const found = reasons(model);
    expect(found["g_part"]).toBe("span");
    expect(found["g_short"]).toBeUndefined();
    expect(floorSpans(model, GROUND).every((s) => s.ok)).toBe(true);
  });

  it("does not require a wall on an upper level that nothing below can hold up", () => {
    const w = 6000;
    const d = 9000;
    const model = houseOf([
      ...shell(GROUND, "g", w, d),
      wall("g_mid", GROUND, { x: 0, y: 4500 }, { x: w, y: 4500 }, "internal", true),
      ...shell(UPPER, "u", w, d),
      wall("u_odd", UPPER, { x: 0, y: 2000 }, { x: w, y: 2000 }, "partition", false),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("r", UPPER, rectPoly(0, 0, w, 13000), "flat"),
    ]);
    expect(reasons(model)["u_odd"]).toBeUndefined();
  });

  it("puts marked walls in the effective set even when nothing requires them", () => {
    const model = houseOf([...shell(GROUND, "g", 5000, 4000, true)], 1);
    expect(analyzeFraming(model).bearingWallIds.size).toBe(4);
    expect(requiredBearing(model)).toEqual([]);
  });

  it("reads the default house: outside walls on both floors are required", () => {
    const found = reasons(createNotASquareHouse("2026-01-01T00:00:00.000Z"));
    expect(found["gf_ext_n"]).toBe("external");
    expect(found["up_ext_court"]).toBe("external");
  });
});

describe("floorSpans", () => {
  it("measures the clear span between wall faces in the short direction", () => {
    const w = 7000;
    const d = 3000;
    const model = houseOf([
      ...shell(GROUND, "g", w, d),
      room("g_a", GROUND, "living", 100, 100, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("r", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const [span] = floorSpans(model, GROUND);
    expect(span!.axis).toBe("y");
    expect(span!.spanMm).toBeCloseTo(2800, 0);
    expect(span!.limitMm).toBe(4500);
    expect(span!.ok).toBe(true);
    expect(span!.load).toBe("floor");
  });

  it("reports a span over the limit for a wide room, with where it runs", () => {
    const w = 9000;
    const d = 6500;
    const model = houseOf([
      ...shell(GROUND, "g", w, d),
      room("g_a", GROUND, "living", 100, 100, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("r", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const [span] = floorSpans(model, GROUND);
    expect(span!.axis).toBe("y");
    expect(span!.spanMm).toBeCloseTo(6300, 0);
    expect(span!.ok).toBe(false);
    expect(span!.from.y).toBeCloseTo(100, 0);
    expect(span!.to.y).toBeCloseTo(6400, 0);
  });

  it("splits the span at a beam", () => {
    const w = 9000;
    const d = 6500;
    const base = houseOf([
      ...shell(GROUND, "g", w, d),
      room("g_a", GROUND, "living", 100, 100, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("r", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const model = withElements(base, beam("b", GROUND, { x: 0, y: 3250 }, { x: w, y: 3250 }, 400, 90, "steel"));
    const [span] = floorSpans(model, GROUND);
    expect(span!.spanMm).toBeLessThan(3200);
    expect(span!.ok).toBe(true);
  });

  it("counts a beam that lands a little short of the wall as supporting the floor next to that wall", () => {
    const w = 9000;
    const d = 6500;
    const base = houseOf([
      ...shell(GROUND, "g", w, d),
      room("g_a", GROUND, "living", 100, 100, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("r", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const model = withElements(base, beam("b", GROUND, { x: 400, y: 3250 }, { x: w - 400, y: 3250 }, 400, 90, "steel"));
    expect(floorSpans(model, GROUND)[0]!.spanMm).toBeLessThan(3200);
  });

  it("handles an L-shaped room by taking the governing strip", () => {
    const w = 10000;
    const d = 10000;
    const l = {
      id: "g_l", kind: "room" as const, systemId: "architecture" as const, levelId: GROUND, roomType: "living" as const,
      polygon: [
        { x: 100, y: 100 }, { x: 9900, y: 100 }, { x: 9900, y: 2000 },
        { x: 2000, y: 2000 }, { x: 2000, y: 9900 }, { x: 100, y: 9900 },
      ],
    };
    const model = houseOf([
      ...shell(GROUND, "g", w, d),
      l,
      ...shell(UPPER, "u", w, d),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("r", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const [span] = floorSpans(model, GROUND);
    // Both arms are narrow, but the corner is 10 m either way: the corner governs.
    expect(span!.spanMm).toBeGreaterThan(9000);
    expect(span!.ok).toBe(false);
  });

  it("is empty for a top storey and for rooms under nothing", () => {
    const model = framedHouse();
    expect(floorSpans(model, UPPER)).toEqual([]);
  });

  it("leaves out a room under a stairwell opening", () => {
    const model = houseOf([
      ...shell(GROUND, "g", 4000, 4000),
      room("g_stair", GROUND, "stair", 100, 100, 3900, 3900),
      ...shell(UPPER, "u", 4000, 4000),
      room("u_stair", UPPER, "stair", 100, 100, 3900, 3900),
      roof("r", UPPER, rectPoly(0, 0, 4000, 4000)),
    ]);
    expect(floorSpans(model, GROUND)).toEqual([]);
  });

  it("ends the joists at a stairwell edge, so the floor beside it spans only to the header", () => {
    const w = 6000;
    const d = 9000;
    const model = houseOf([
      ...shell(GROUND, "g", w, d),
      room("g_a", GROUND, "living", 100, 5000, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_stair", UPPER, "stair", 100, 100, w - 100, 4900),
      room("u_a", UPPER, "bedroom", 100, 5000, w - 100, d - 100),
      roof("r", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const [span] = floorSpans(model, GROUND);
    // North-south the room only carries floor from 5000 to 8900, not up to the north wall.
    expect(span!.axis).toBe("y");
    expect(span!.spanMm).toBeCloseTo(3900, 0);
  });
});

describe("roof spans and edges", () => {
  it("measures a hip roof between the bearing outside walls", () => {
    const [span] = roofSpans(framedHouse());
    expect(span!.load).toBe("roof");
    expect(span!.limitMm).toBe(9000);
    expect(span!.ok).toBe(true);
  });

  it("holds a flat roof to the ceiling joist limit", () => {
    const model = houseOf([...shell(GROUND, "g", 9000, 6000), roof("r", GROUND, rectPoly(0, 0, 9000, 6000), "flat")], 1);
    const [span] = roofSpans(model);
    expect(span!.limitMm).toBe(4800);
    expect(span!.ok).toBe(false);
  });

  it("finds a floating roof edge and accepts overhangs and supported porches", () => {
    const model = framedHouse();
    const floating = roofEdgeSupport(withElements(model, roof("roof", UPPER, rectPoly(0, 0, 8000, 9000))))[0]!;
    expect(floating.ok).toBe(false);
    expect(floating.worst!.unsupportedMm).toBeGreaterThan(3000);
    const overhang = roofEdgeSupport(withElements(model, roof("roof", UPPER, rectPoly(-800, -800, 8800, 6800))))[0]!;
    expect(overhang.ok).toBe(true);
  });
});

describe("stairOpenings", () => {
  it("lists the edges of each stair room above the lowest level with their unsupported runs", () => {
    const model = houseOf([
      ...shell(GROUND, "g", 8000, 6000),
      wall("g_mid", GROUND, { x: 0, y: 3000 }, { x: 8000, y: 3000 }, "internal", true),
      ...shell(UPPER, "u", 8000, 6000),
      room("u_stair", UPPER, "stair", 1000, 500, 2000, 5500),
      roof("r", UPPER, rectPoly(0, 0, 8000, 6000)),
    ]);
    const [opening] = stairOpenings(model);
    expect(opening!.roomId).toBe("u_stair");
    expect(opening!.supportLevelId).toBe(GROUND);
    expect(opening!.edges).toHaveLength(4);
    // The wall at y = 3000 crosses both long edges, so no run reaches the joist limit.
    expect(opening!.unsupportedEdges).toEqual([]);
  });

  it("finds nothing on a single storey", () => {
    expect(stairOpenings(houseOf([room("s", GROUND, "stair", 0, 0, 1000, 3000)], 1))).toEqual([]);
  });
});

describe("lateralBracing", () => {
  it("checks recessed parallel walls separately even when they face the same way", () => {
    const front = wall("front", GROUND, { x: 0, y: 0 }, { x: 6000, y: 0 }, "external", true);
    const recessed = wall("recessed", GROUND, { x: 0, y: 3000 }, { x: 6000, y: 3000 }, "external", true);
    const model = houseOf([
      front, recessed,
      room("inside_front", GROUND, "living", 0, 100, 6000, 1000),
      room("inside_recessed", GROUND, "living", 0, 3100, 6000, 4000),
      windowOn("glass", front, 200, 5600),
    ], 1);
    const lines = lateralBracing(model).filter((line) => line.side === "north");
    expect(lines).toHaveLength(2);
    expect(lines.find((line) => line.wallIds.includes(front.id))?.tooOpen).toBe(true);
    expect(lines.find((line) => line.wallIds.includes(recessed.id))?.tooOpen).toBe(false);
  });

  it("measures the solid share of each outside wall line by side", () => {
    const lines = lateralBracing(framedHouse());
    const southGround = lines.find((l) => l.levelId === GROUND && l.side === "south")!;
    expect(southGround.lengthMm).toBeCloseTo(8000, 0);
    expect(southGround.solidMm).toBeCloseTo(5600, 0);
    expect(southGround.tooOpen).toBe(false);
    expect(southGround.bareCorners).toEqual([]);
    expect(lines.map((l) => l.side).sort()).toContain("north");
    expect(new Set(lines.map((l) => l.levelId))).toEqual(new Set([GROUND, UPPER]));
  });

  it("finds a mostly glazed line and bare corners", () => {
    const model = framedHouse();
    const south = model.elements["g_s"] as ReturnType<typeof wall>;
    const glazed = withElements(model, windowOn("wide1", south, 200, 3800), windowOn("wide2", south, 4100, 3700), doorOn("d", south, 7000, 900));
    const line = lateralBracing(glazed).find((l) => l.levelId === GROUND && l.side === "south")!;
    expect(line.tooOpen).toBe(true);
    expect(line.solidFraction).toBeLessThan(0.25);
    expect(line.bareCorners.length).toBeGreaterThan(0);
  });

  it("ignores short returns", () => {
    const lines = lateralBracing(createNotASquareHouse("2026-01-01T00:00:00.000Z"));
    expect(lines.every((l) => l.lengthMm >= 2400)).toBe(true);
  });
});

describe("levels", () => {
  it("counts the floors above a level", () => {
    const model = framedHouse();
    expect(storeysAbove(model, GROUND)).toBe(1);
    expect(storeysAbove(model, UPPER)).toBe(0);
    expect(analyzeFraming(model).bearingWallIds.size).toBeGreaterThanOrEqual(10);
  });
});
