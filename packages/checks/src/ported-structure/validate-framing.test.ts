import { describe, expect, it } from "vitest";
import { createNotASquareHouse } from "@/core/samples/not-a-square";
import { createSampleHouse } from "@/core/samples/two-storey";
import { normalizeIssue } from "@/core/validation/issue";
import { validateStructure } from "./helpers";
import { buildingOfDoc, sourceOf } from "../index";
import { importHouse } from "@hearth/model/adapter";
import {
  GROUND, UPPER, beam, doorOn, framedHouse, houseOf, post, rectPoly, roof, room, shell, wall, windowOn,
  withElements, withoutBearingFlags, withoutElements,
} from "@/core/structure/test-fixtures";

const codes = (issues: { code?: string }[]) => issues.map((i) => i.code);

describe("structure is mandatory", () => {
  it("passes a correctly framed house with no findings", () => {
    expect(validateStructure(framedHouse())).toEqual([]);
  });

  it("finds the missing headers of the default house once they are stripped, and asks for no flag: bearing is measured, never declared", () => {
    const stripped = withoutBearingFlags(createNotASquareHouse("2026-01-01T00:00:00.000Z"));
    const issues = validateStructure(stripped);
    expect(issues.some((i) => i.code === "struct.wall.opening")).toBe(true);
    expect(codes(issues)).not.toContain("struct.wall.bearing.missing");
  });

  it("asks for no flag of the two-storey sample either, whatever it carries", () => {
    const issues = validateStructure(withoutBearingFlags(createSampleHouse("2026-01-01T00:00:00.000Z")));
    expect(codes(issues)).not.toContain("struct.wall.bearing.missing");
  });

  it("holds a framed house stripped of every flag to the same findings as the flagged one: nothing is declared", () => {
    const flagged = validateStructure(framedHouse()).map((i) => i.id);
    expect(validateStructure(withoutBearingFlags(framedHouse())).map((i) => i.id)).toEqual(flagged);
  });

  it("does not demand bearing walls on a single storey with no roof", () => {
    const model = houseOf([...shell(GROUND, "g", 5000, 4000, false)], 1);
    expect(codes(validateStructure(model))).not.toContain("struct.wall.bearing.missing");
  });

  it("holds a wide opening in a required wall to the header rules even when unmarked", () => {
    const model = framedHouse();
    const north = model.elements["g_n"] as ReturnType<typeof wall>;
    const opened = withElements(
      { ...model, elements: { ...model.elements, g_n: { ...north, isLoadBearing: false } } },
      doorOn("g_wide", north, 2000, 2400),
    );
    const issues = validateStructure(opened);
    expect(issues.some((i) => i.id === "struct.wall.opening.g_n")).toBe(true);
    const sized = withElements(opened, doorOn("g_wide", north, 2000, 2400, { material: "lvl", depthMm: 300, bearingMm: 150 }));
    expect(validateStructure(sized).some((i) => i.id === "struct.wall.opening.g_n")).toBe(false);
  });

  it("checks the load path of the walls the building needs to carry load, marked or not", () => {
    const model = framedHouse();
    // The upper outside wall to the west stands on nothing once the ground wall under it goes.
    const issues = validateStructure(withoutElements(model, "g_w"));
    expect(issues.some((i) => i.code === "struct.loadpath.wall")).toBe(true);
  });
});

describe("floor span", () => {
  it("flags a wide open-plan ground floor under an upper floor", () => {
    const w = 9000;
    const d = 7000;
    const model = houseOf([
      ...shell(GROUND, "g", w, d),
      room("g_open", GROUND, "living", 100, 100, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("roof", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const issue = validateStructure(model).find((i) => i.id === "struct.floor.span.g_open");
    expect(issue?.severity).toBe("error");
    expect(issue?.message).toContain("6.");
    expect(issue?.message).toContain("4.50 m");
    expect(issue?.suggestion).toMatch(/beam/);
    expect(normalizeIssue(issue!).blocking).toBe(true);
  });

  it("clears once a beam with posts breaks the span", () => {
    const w = 9000;
    const d = 7000;
    const base = houseOf([
      ...shell(GROUND, "g", w, d),
      room("g_open", GROUND, "living", 100, 100, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("roof", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const framed = withElements(
      base,
      beam("b1", GROUND, { x: 0, y: 3500 }, { x: w, y: 3500 }, 450, 90, "steel"),
      post("p1", GROUND, { x: 3000, y: 3500 }, 100, undefined, "steel"),
      post("p2", GROUND, { x: 6000, y: 3500 }, 100, undefined, "steel"),
    );
    const found = codes(validateStructure(framed));
    expect(found).not.toContain("struct.floor.span");
  });

  it("uses a bearing wall to keep the span legal instead of flagging it, and the building finds the wall bears because of that span", () => {
    const w = 8000;
    const d = 6000;
    const model = houseOf([
      ...shell(GROUND, "g", w, d),
      wall("g_part", GROUND, { x: 0, y: 3000 }, { x: w, y: 3000 }, "partition", false),
      room("g_a", GROUND, "living", 100, 100, w - 100, 2950),
      room("g_b", GROUND, "kitchen", 100, 3050, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("roof", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const issues = validateStructure(model);
    expect(codes(issues)).not.toContain("struct.floor.span");
    const product = buildingOfDoc(sourceOf({ ...model })!.doc).structure.bearing.find((v) => v.wall === "g_part");
    expect(product?.reason).toBe("span");
  });

  it("ignores a room under a stairwell opening", () => {
    const w = 4000;
    const d = 4000;
    const model = houseOf([
      ...shell(GROUND, "g", w, d),
      room("g_stair", GROUND, "stair", 100, 100, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_stair", UPPER, "stair", 100, 100, w - 100, d - 100),
      roof("roof", UPPER, rectPoly(0, 0, w, d)),
    ]);
    expect(codes(validateStructure(model))).not.toContain("struct.floor.span");
  });
});

describe("beams and posts", () => {
  const twoLevels = () => framedHouse();

  it("flags a 45 x 50 beam spanning 3.9 m", () => {
    const model = withElements(
      twoLevels(),
      beam("thin", GROUND, { x: 0, y: 1500 }, { x: 3900, y: 1500 }, 50, 45),
      post("tp1", GROUND, { x: 0, y: 1500 }, 140),
      post("tp2", GROUND, { x: 3900, y: 1500 }, 140),
    );
    const issue = validateStructure(model).find((i) => i.id === "struct.beam.size.thin");
    expect(issue?.severity).toBe("error");
    expect(issue?.message).toContain("deep");
    expect(issue?.message).toContain("3.90 m");
  });

  it("accepts a beam deep enough for its span, more depth needed under a floor than under the roof only", () => {
    const supports = [post("sp1", GROUND, { x: 500, y: 1500 }), post("sp2", GROUND, { x: 4400, y: 1500 })];
    const upperSupports = [post("sq1", UPPER, { x: 500, y: 1500 }), post("sq2", UPPER, { x: 4400, y: 1500 })];
    // 3.9 m: floor rule needs 330 (lvl), roof rule needs 250.
    const floorBeam = (depth: number) => withElements(twoLevels(), ...supports, beam("bf", GROUND, { x: 500, y: 1500 }, { x: 4400, y: 1500 }, depth));
    const roofBeam = (depth: number) => withElements(twoLevels(), ...upperSupports, beam("br", UPPER, { x: 500, y: 1500 }, { x: 4400, y: 1500 }, depth));
    expect(validateStructure(floorBeam(300)).some((i) => i.id === "struct.beam.size.bf")).toBe(true);
    expect(validateStructure(floorBeam(340)).some((i) => i.id === "struct.beam.size.bf")).toBe(false);
    expect(validateStructure(roofBeam(260)).some((i) => i.id === "struct.beam.size.br")).toBe(false);
    expect(validateStructure(roofBeam(200)).some((i) => i.id === "struct.beam.size.br")).toBe(true);
  });

  it("flags a beam narrower than its material allows", () => {
    const model = withElements(
      twoLevels(),
      post("np1", GROUND, { x: 500, y: 1500 }),
      post("np2", GROUND, { x: 1500, y: 1500 }),
      beam("narrow", GROUND, { x: 500, y: 1500 }, { x: 1500, y: 1500 }, 300, 30),
    );
    expect(validateStructure(model).find((i) => i.id === "struct.beam.size.narrow")?.message).toContain("wide");
  });

  it("keeps an absolute maximum span per material, whatever the depth", () => {
    const model = withElements(
      twoLevels(),
      post("ap1", UPPER, { x: 0, y: 1500 }),
      post("ap2", UPPER, { x: 7000, y: 1500 }),
      beam("huge", UPPER, { x: 0, y: 1500 }, { x: 7000, y: 1500 }, 900, 90, "lvl"),
    );
    const issues = validateStructure(model);
    expect(issues.some((i) => i.id === "struct.beam.span.huge")).toBe(true);
    expect(issues.some((i) => i.id === "struct.beam.size.huge")).toBe(false);
  });

  it("flags a post smaller than its height and load need", () => {
    const model = withElements(twoLevels(), post("slim", GROUND, { x: 2000, y: 3000 }, 90));
    const issue = validateStructure(model).find((i) => i.id === "struct.post.size.slim");
    expect(issue?.severity).toBe("error");
    expect(issue?.message).toContain("140 mm");
  });

  it("wants a wider post under a floor than under the roof alone", () => {
    const size = 140;
    const ground = validateStructure(withElements(twoLevels(), post("pg", GROUND, { x: 2000, y: 3000 }, size)));
    const upper = validateStructure(withElements(twoLevels(), post("pu", UPPER, { x: 2000, y: 3000 }, size)));
    expect(ground.some((i) => i.id === "struct.post.size.pg")).toBe(false);
    expect(upper.some((i) => i.id === "struct.post.size.pu")).toBe(false);
    // A post that carries two storeys is one post as high as both, and wants more than one under a single floor.
    const tall = validateStructure(withElements(twoLevels(), post("pt", GROUND, { x: 2000, y: 3000 }, 140, 5400)));
    expect(tall.some((i) => i.id === "struct.post.size.pt")).toBe(true);
  });

  it("cannot hold a post that does not reach a storey top: the importer takes it to the nearest and says so, and no height finding is made", () => {
    const model = withElements(twoLevels(), post("short", GROUND, { x: 2000, y: 3000 }, 140, 2000));
    const made = importHouse({ ...model });
    expect(made.ok && made.history.losses.filter((l) => l.code === "post.height-snapped").map((l) => l.at)).toEqual(["elements/short"]);
    expect(validateStructure(model).some((i) => i.code === "struct.post.height")).toBe(false);
  });
});

describe("roof support", () => {
  it("draws the roof of the spaces it covers: a roof polygon wider than its walls is rederived from them, so its edge never floats", () => {
    const wide = withElements(framedHouse(), roof("roof", UPPER, rectPoly(0, 0, 8000, 9000)));
    const made = importHouse({ ...wide });
    expect(made.ok && made.history.losses.some((l) => l.code === "roof.outline-rederived" && l.at === "elements/roof")).toBe(true);
    expect(validateStructure(wide).some((i) => i.id === "struct.roof.support.edge.roof")).toBe(false);
  });

  it("accepts an overhang within a cantilever", () => {
    const model = withElements(framedHouse(), roof("roof", UPPER, rectPoly(-600, -600, 8600, 6600)));
    expect(codes(validateStructure(model))).not.toContain("struct.roof.support");
  });

  it("accepts a covered porch held up by a beam and posts", () => {
    const model = withElements(
      framedHouse(),
      roof("roof", UPPER, rectPoly(0, 0, 8000, 8500)),
      beam("porch", UPPER, { x: 0, y: 8000 }, { x: 4000, y: 8000 }, 300, 90),
      beam("porch2", UPPER, { x: 4000, y: 8000 }, { x: 8000, y: 8000 }, 300, 90),
      post("pp0", UPPER, { x: 0, y: 8000 }, 140),
      post("pp1", UPPER, { x: 4000, y: 8000 }, 140),
      post("pp2", UPPER, { x: 8000, y: 8000 }, 140),
    );
    expect(validateStructure(model).some((i) => i.id === "struct.roof.support.edge.roof")).toBe(false);
  });

  it("flags a flat roof spanning past the joist limit, and clears it with a bearing wall", () => {
    const w = 9000;
    const d = 6000;
    const open = houseOf(
      [
        ...shell(GROUND, "g", w, d),
        room("g_a", GROUND, "living", 100, 100, w - 100, d - 100),
        roof("flat", GROUND, rectPoly(0, 0, w, d), "flat"),
      ],
      1,
    );
    expect(validateStructure(open).some((i) => i.id === "struct.roof.support.flat")).toBe(true);
    const held = withElements(open, wall("g_mid", GROUND, { x: 4500, y: 0 }, { x: 4500, y: d }, "internal", true));
    expect(validateStructure(held).some((i) => i.id === "struct.roof.support.flat")).toBe(false);
  });

  it("flags a pitched roof wider than a truss can span", () => {
    const w = 14000;
    const d = 12000;
    const model = houseOf(
      [
        ...shell(GROUND, "g", w, d),
        room("g_a", GROUND, "living", 100, 100, w - 100, d - 100),
        roof("big", GROUND, rectPoly(0, 0, w, d), "gable"),
      ],
      1,
    );
    expect(validateStructure(model).some((i) => i.id === "struct.roof.support.big")).toBe(true);
  });
});

describe("stairwell opening", () => {
  function houseWithStair(stairWidth: number, stairDepth: number, crossWall = true) {
    const w = 9000;
    const d = 9000;
    return houseOf([
      ...shell(GROUND, "g", w, d),
      ...(crossWall ? [wall("g_a", GROUND, { x: 0, y: 4500 }, { x: w, y: 4500 }, "internal", true)] : []),
      wall("g_b", GROUND, { x: 4500, y: 0 }, { x: 4500, y: d }, "internal", true),
      room("g_room", GROUND, "living", 100, 100, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      ...(crossWall ? [wall("u_a", UPPER, { x: 0, y: 4500 }, { x: w, y: 4500 }, "internal", true)] : []),
      wall("u_b", UPPER, { x: 4500, y: 0 }, { x: 4500, y: d }, "internal", true),
      room("u_stair", UPPER, "stair", 1200, 1200, 1200 + stairWidth, 1200 + stairDepth),
      room("u_rest", UPPER, "bedroom", 5000, 5000, 8500, 8500),
      roof("roof", UPPER, rectPoly(0, 0, w, d)),
    ]);
  }

  it("accepts a normal stairwell", () => {
    expect(validateStructure(houseWithStair(1000, 3000)).some((i) => i.code === "struct.stair.opening")).toBe(false);
  });

  it("accepts a long stairwell edge that sits on a bearing wall", () => {
    // Edge at y = 4500 lies on the ground bearing wall: 5 m long along it is fully supported.
    const issue = validateStructure(houseWithStair(5000, 3300));
    expect(issue.some((i) => i.code === "struct.stair.opening")).toBe(false);
  });
});

describe("lateral bracing", () => {
  it("flags an outside wall line that is almost all glass", () => {
    const model = framedHouse();
    const south = model.elements["g_s"] as ReturnType<typeof wall>;
    const glazed = withElements(
      model,
      windowOn("glass1", south, 100, 3800),
      windowOn("glass2", south, 4000, 3800),
    );
    const issue = validateStructure(withoutElements(glazed, "g_win_1", "g_win_2")).find(
      (i) => i.code === "struct.lateral.bracing" && i.levelId === GROUND,
    );
    expect(issue?.severity).toBe("error");
    expect(normalizeIssue(issue!).blocking).toBe(true);
    expect(issue?.message).toContain("south");
    expect(issue?.message).toMatch(/\d+% solid/);
  });

  it("only warns when the wall is solid enough but a corner has no solid stretch", () => {
    const model = framedHouse();
    const north = model.elements["u_n"] as ReturnType<typeof wall>;
    // Window runs into both corners of the upper north wall; 4 m of solid wall sits in the middle.
    const cornered = withoutElements(
      withElements(model, windowOn("cw1", north, 0, 1800), windowOn("cw2", north, 6200, 1800)),
      "u_win_3", "u_win_4",
    );
    const issue = validateStructure(cornered).find((i) => i.code === "struct.lateral.bracing" && i.levelId === UPPER);
    expect(issue?.severity).toBe("warning");
    expect(normalizeIssue(issue!).blocking).toBe(false);
  });

  it("is quiet for a normal amount of glass", () => {
    expect(codes(validateStructure(framedHouse()))).not.toContain("struct.lateral.bracing");
  });
});
