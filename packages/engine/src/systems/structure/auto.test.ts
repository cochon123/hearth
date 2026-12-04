import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import {
  GROUND, UPPER, beam, doorOn, framedHouse, houseOf, post, rectPoly, roof, room, shell, wall, windowOn,
  withElements, withoutBearingFlags, withoutElements,
} from "@/core/structure/test-fixtures";
import { architectureFindings } from "@hearth/checks";
import { buildDefaultHouse, buildSampleHouse } from "@/systems/sample";
import { frameSummary, planFrame } from "./auto";
import { structureCommands } from "./commands";
import { buildingFindings } from "@/core/building-checks";

/** The findings are read off the building the compiler makes of the house; each ask is of a fresh object, as the app's edits make them. */
const validateStructure = (model: HouseModel) => buildingFindings("structure")({ ...model });

const reduce = createReduce(structureCommands);

function frame(model: HouseModel, levelId?: string): HouseModel {
  return planFrame(model, { levelId }).model;
}

/** Errors the structure checks would report, leaving out the bracing choice the person makes. */
function errors(model: HouseModel) {
  return validateStructure(model).filter((i) => i.severity === "error" && i.code !== "struct.lateral.bracing");
}

function expectFramed(model: HouseModel) {
  const framed = frame(model);
  expect(errors(framed).map((i) => `${i.code}: ${i.message}`)).toEqual([]);
  // Framing a framed house changes nothing.
  expect(planFrame(framed).commands).toEqual([]);
  return framed;
}

function hardSpatial(model: HouseModel) {
  // Read from the building the walls make, like every architecture finding.
  return architectureFindings({ ...model, elements: { ...model.elements } }).filter((i) => (i.code ?? "").startsWith("arch.spatial.") && i.severity === "error").map((i) => i.id);
}

function stripStructure(model: HouseModel): HouseModel {
  const flags = withoutBearingFlags(model);
  const elements: Record<string, HouseElement> = {};
  for (const [id, el] of Object.entries(flags.elements)) if (el.kind !== "beam" && el.kind !== "post") elements[id] = el;
  return { ...flags, elements };
}

describe("structure.autoFrame on hand-made houses", () => {
  it("keeps fixing other beams when one beam cannot be supported clear of a stairwell", () => {
    const model = houseOf([
      room("stairs", GROUND, "stair", 0, 0, 3000, 3000),
      beam("blocked", GROUND, { x: 500, y: 1000 }, { x: 2000, y: 1000 }, 300),
      beam("fixable", GROUND, { x: 5000, y: 1000 }, { x: 7000, y: 1000 }, 300),
    ], 1);
    const plan = planFrame(model);
    expect(validateStructure(plan.model).filter((issue) => issue.elementIds.includes("fixable"))).toEqual([]);
    // (a beam with nothing to rest on is no part of the building, so the editor's findings cannot ask for it: the framer leaves it as it is)
    expect(plan.model.elements["blocked"]).toEqual(model.elements["blocked"]);
    expect(planFrame(plan.model).commands).toEqual([]);
  });

  it("marks every required wall and sizes the headers of a stripped, framed house", () => {
    const stripped = withoutBearingFlags(framedHouse());
    const plan = planFrame(stripped);
    expect(plan.report.wallsMarked).toBeGreaterThan(0);
    expect(errors(plan.model)).toEqual([]);
    expect(planFrame(plan.model).commands).toEqual([]);
  });

  it("leaves a correctly framed house alone", () => {
    const plan = planFrame(framedHouse());
    expect(plan.commands).toEqual([]);
    expect(frameSummary(plan.report)).toMatch(/already holds together/);
  });

  it("puts a beam under the middle of a wide open-plan ground floor", () => {
    const w = 9000;
    const d = 7000;
    const model = houseOf([
      ...shell(GROUND, "g", w, d),
      room("g_open", GROUND, "living", 100, 100, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("roof", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const plan = planFrame(model);
    expect(plan.report.beamsAdded).toBeGreaterThanOrEqual(1);
    expect(errors(plan.model)).toEqual([]);
    expect(planFrame(plan.model).commands).toEqual([]);
    const beams = Object.values(plan.model.elements).filter((el) => el.kind === "beam");
    expect(beams.every((b) => b.levelId === GROUND)).toBe(true);
  });

  it("adds posts, stacked to the ground, where a beam runs long", () => {
    const w = 15000;
    const d = 9000;
    const model = houseOf([
      ...shell(GROUND, "g", w, d),
      room("g_open", GROUND, "living", 100, 100, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("roof", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const framed = expectFramed(model);
    expect(Object.values(framed.elements).some((el) => el.kind === "post")).toBe(true);
    for (const post of Object.values(framed.elements).filter((el) => el.kind === "post")) {
      expect(post.kind === "post" && post.heightMm).toBe(2700);
    }
  });

  it("frames a flat roof that spans past the joist limit and a pitched roof past truss reach", () => {
    const flat = houseOf(
      [...shell(GROUND, "g", 9000, 6000), room("g_a", GROUND, "living", 100, 100, 8900, 5900), roof("flat", GROUND, rectPoly(0, 0, 9000, 6000), "flat")],
      1,
    );
    expectFramed(flat);
    const big = houseOf(
      [...shell(GROUND, "g", 14000, 12000), room("g_a", GROUND, "living", 100, 100, 13900, 11900), roof("big", GROUND, rectPoly(0, 0, 14000, 12000), "gable")],
      1,
    );
    expectFramed(big);
  });

  it("supports the long edge of a stairwell", () => {
    const w = 9000;
    const model = houseOf([
      ...shell(GROUND, "g", w, w),
      wall("g_b", GROUND, { x: 4500, y: 0 }, { x: 4500, y: w }, "internal", true),
      room("g_room", GROUND, "living", 100, 100, w - 100, w - 100),
      ...shell(UPPER, "u", w, w),
      wall("u_b", UPPER, { x: 4500, y: 0 }, { x: 4500, y: w }, "internal", true),
      room("u_stair", UPPER, "stair", 1200, 1200, 2200, 6400),
      room("u_rest", UPPER, "bedroom", 5000, 5000, 8500, 8500),
      roof("roof", UPPER, rectPoly(0, 0, w, w)),
    ]);
    // (a stair room with no stair above or below it is not a stairwell in the building; the framer still gives the long edge its support)
    expectFramed(model);
  });

  it("resizes undersized beams and posts and sets post height to the storey", () => {
    const model = withElements(
      framedHouse(),
      beam("thin", GROUND, { x: 0, y: 1500 }, { x: 3900, y: 1500 }, 50, 20),
      post("tp1", GROUND, { x: 200, y: 1500 }, 140),
      post("tp2", GROUND, { x: 3700, y: 1500 }, 140),
      post("slim", GROUND, { x: 2000, y: 1500 }, 90, 2000),
    );
    const framed = expectFramed(model);
    const slim = framed.elements["slim"]!;
    expect(slim.kind === "post" && slim.sizeMm).toBeGreaterThanOrEqual(140);
    expect(slim.kind === "post" && slim.heightMm).toBe(2700);
    const thin = framed.elements["thin"]!;
    expect(thin.kind === "beam" && thin.depthMm).toBeGreaterThan(50);
  });

  it("bears the ends of a beam that hangs in the air", () => {
    const model = withElements(framedHouse(), beam("float", GROUND, { x: 1000, y: 1500 }, { x: 3000, y: 1500 }, 300));
    expectFramed(model);
  });

  it("carries a beam that runs too long by adding a post", () => {
    const model = withElements(
      framedHouse(),
      post("ap1", UPPER, { x: 1000, y: 1500 }),
      post("ap2", UPPER, { x: 7000, y: 1500 }),
      beam("huge", UPPER, { x: 1000, y: 1500 }, { x: 7000, y: 1500 }, 200, 90, "timber"),
    );
    expectFramed(model);
  });

  it("carries a bearing wall that has nothing below it", () => {
    const model = withoutElements(framedHouse(), "g_w");
    expect(validateStructure(model).some((i) => i.code === "struct.loadpath.wall")).toBe(true);
    expectFramed(model);
  });

  it("stacks a post on an upper floor down to the ground", () => {
    const model = withElements(framedHouse(), post("float", UPPER, { x: 2000, y: 1500 }, 140));
    expect(validateStructure(model).some((i) => i.id === "struct.loadpath.post.float")).toBe(true);
    const framed = expectFramed(model);
    expect(Object.values(framed.elements).filter((el) => el.kind === "post" && el.levelId === GROUND).length).toBe(1);
  });

  it("holds up a roof edge that floats", () => {
    const model = withElements(framedHouse(), roof("roof", UPPER, rectPoly(0, 0, 8000, 9000)));
    // (the building draws a roof over the spaces it covers, so its edge sits on their walls: the old polygon is rederived)
    expectFramed(model);
  });

  it("picks a stronger header material when the depth will not fit under the wall top", () => {
    const base = framedHouse();
    const north = base.elements["u_n"] as ReturnType<typeof wall>;
    const model = withElements(base, { ...windowOn("tall", north, 2000, 2400), heightMm: 1500, sillHeightMm: 1000 });
    const framed = expectFramed(model);
    const tall = framed.elements["tall"]!;
    expect(tall.kind === "window" && tall.lintel?.material).toBe("steel");
  });

  it("resizes a header that is too shallow and keeps one that already holds", () => {
    const base = framedHouse();
    const south = base.elements["g_s"] as ReturnType<typeof wall>;
    const good = { material: "lvl" as const, depthMm: 300, bearingMm: 150 };
    const model = withElements(base, doorOn("wide_ok", south, 3000, 1500, good), doorOn("wide_bad", south, 5200, 2400, { ...good, depthMm: 100 }));
    const framed = expectFramed(model);
    expect(framed.elements["wide_ok"]).toEqual(model.elements["wide_ok"]);
    const bad = framed.elements["wide_bad"]!;
    expect(bad.kind === "door" && bad.lintel!.depthMm).toBeGreaterThan(100);
  });

  it("only touches the level it is asked about, but still carries supports below it", () => {
    const stripped = withoutBearingFlags(framedHouse());
    const plan = planFrame(stripped, { levelId: UPPER });
    const marked = Object.values(plan.model.elements).filter((el) => el.kind === "wall" && el.isLoadBearing);
    expect(marked.length).toBeGreaterThan(0);
    expect(marked.every((el) => el.levelId === UPPER)).toBe(true);
    expect(planFrame(stripped, { levelId: "nope" }).commands).toEqual([]);
  });

  it("says what is left for the person when a side is mostly glass", () => {
    const model = framedHouse();
    const south = model.elements["g_s"] as ReturnType<typeof wall>;
    const glazed = withElements(
      withoutElements(model, "g_win_1", "g_win_2"),
      windowOn("glass1", south, 100, 3800),
      windowOn("glass2", south, 4000, 3800),
    );
    const plan = planFrame(glazed);
    expect(plan.report.decisions.join(" ")).toMatch(/south/);
    expect(frameSummary(plan.report)).toMatch(/decide/);
  });

  it("never lets a post land in a doorway", () => {
    const w = 9000;
    const d = 7000;
    const g = shell(GROUND, "g", w, d);
    const south = g.find((el) => el.id === "g_s")!;
    const model = houseOf([
      ...g,
      doorOn("g_door", south, 4000, 900),
      room("g_open", GROUND, "living", 100, 100, w - 100, d - 100),
      ...shell(UPPER, "u", w, d),
      room("u_a", UPPER, "bedroom", 100, 100, w - 100, d - 100),
      roof("roof", UPPER, rectPoly(0, 0, w, d)),
    ]);
    const framed = expectFramed(model);
    expect(hardSpatial(framed)).toEqual(hardSpatial(model));
  });
});

describe("structure.autoFrame command", () => {
  it("frames through the reducer exactly like the planner", () => {
    const stripped = withoutBearingFlags(framedHouse());
    const viaCommand = reduce(stripped, { type: "structure.autoFrame", payload: {} });
    expect(errors(viaCommand)).toEqual([]);
    expect(planFrame(viaCommand).commands).toEqual([]);
  });

  it("is what the findings offer as their fix", () => {
    const model = withElements(framedHouse(), beam("thin", GROUND, { x: 0, y: 1500 }, { x: 3900, y: 1500 }, 50, 45), post("tp1", GROUND, { x: 0, y: 1500 }), post("tp2", GROUND, { x: 3900, y: 1500 }));
    const issue = validateStructure(model).find((i) => i.id === "struct.beam.size.thin")!;
    expect(issue.fix).toEqual({ type: "structure.autoFrame", payload: { levelId: GROUND } });
    expect(errors(reduce(model, issue.fix!))).toEqual([]);
  });
});

describe("structure defaults", () => {
  it("stands a new post the storey's height and sizes it for what it carries", () => {
    const model = framedHouse();
    const withPost = reduce(model, { type: "structure.addPost", payload: { id: "p_new", levelId: GROUND, position: { x: 2000, y: 1500 } } });
    const ground = withPost.elements["p_new"]!;
    expect(ground.kind === "post" && ground.heightMm).toBe(2700);
    expect(ground.kind === "post" && ground.sizeMm).toBeGreaterThanOrEqual(140);
    expect(validateStructure(withPost).some((i) => i.id === "struct.post.size.p_new" || i.id === "struct.post.height.p_new")).toBe(false);
  });

  it("makes a new beam deep enough for its length", () => {
    const model = reduce(framedHouse(), {
      type: "structure.addBeam",
      payload: { id: "b_new", levelId: GROUND, a: { x: 500, y: 1500 }, b: { x: 4400, y: 1500 } },
    });
    const made = model.elements["b_new"]!;
    expect(made.kind === "beam" && made.depthMm).toBeGreaterThanOrEqual(330);
    const explicit = reduce(framedHouse(), {
      type: "structure.addBeam",
      payload: { id: "b_thin", levelId: GROUND, a: { x: 500, y: 1500 }, b: { x: 4400, y: 1500 }, depthMm: 120 },
    }).elements["b_thin"]!;
    expect(explicit.kind === "beam" && explicit.depthMm).toBe(120);
  });
});

describe("structure.autoFrame on the sample houses", () => {
  for (const [name, build] of [["default house", buildDefaultHouse], ["sample house", buildSampleHouse]] as const) {
    it(`frames the ${name} once bearing flags, headers, beams and posts are stripped`, () => {
      const stripped = stripStructure(build("2026-01-01T00:00:00.000Z"));
      expect(validateStructure(stripped).length).toBeGreaterThan(0);
      const plan = planFrame(stripped);
      expect(errors(plan.model).map((i) => `${i.code}: ${i.message}`)).toEqual([]);
      expect(planFrame(plan.model).commands).toEqual([]);
      // Nothing it drew lands in a doorway or a stairwell.
      expect(hardSpatial(plan.model)).toEqual(hardSpatial(stripped));
    }, 60000);
  }
});
