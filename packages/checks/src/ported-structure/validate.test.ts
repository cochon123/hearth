import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { structureCommands } from "@/systems/structure/commands";
import { validateStructure } from "./helpers";
import { absoluteMaxBeamSpanMm } from "@/core/structure/sizing";
import { createEmptyHouse } from "@/core/samples/empty";
import { importHouse } from "@hearth/model/adapter";
import { framedHouse, doorOn, beam as beamOf, withElements } from "@/core/structure/test-fixtures";
import type { WallElement } from "@/core/model/elements";

const reduce = createReduce({ ...architectureCommands, ...structureCommands });

/** The framed house's bearing north wall of the ground floor (8 m, outside), with a 2.4 m door in it. */
function bearingWallWithWideDoor(lintel?: { material: "timber" | "lvl" | "steel" | "concrete"; depthMm: number; bearingMm: number }) {
  const model = framedHouse();
  const north = model.elements["g_n"] as WallElement;
  return withElements(model, doorOn("wide_door", north, 2000, 2400, lintel));
}

describe("structure span rule", () => {
  it("blocks when a beam spans more than its material allows without a post", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const length = absoluteMaxBeamSpanMm("lvl") + 500;
    // (a beam in a building rests on something at each end: here, a post at each)
    let withBeam = reduce(empty, { type: "structure.addPost", payload: { id: "post_a", levelId, position: { x: 0, y: 0 } } });
    withBeam = reduce(withBeam, { type: "structure.addPost", payload: { id: "post_b", levelId, position: { x: length, y: 0 } } });
    withBeam = reduce(withBeam, { type: "structure.addBeam", payload: { id: "beam_long", levelId, a: { x: 0, y: 0 }, b: { x: length, y: 0 } } });
    const issues = validateStructure(withBeam);
    expect(issues.some((i) => i.id.includes("struct.beam.span") && i.severity === "error")).toBe(true);
  });

  it("is quiet when a post breaks the span", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const withBeam = reduce(empty, {
      type: "structure.addBeam",
      payload: {
        id: "beam_long",
        levelId,
        a: { x: 0, y: 0 },
        b: { x: 8000, y: 0 },
      },
    });
    let withPost = reduce(withBeam, { type: "structure.addPost", payload: { id: "post_mid", levelId, position: { x: 4000, y: 0 } } });
    for (const [id, x] of [["post_start", 0], ["post_end", 8000]] as const) withPost = reduce(withPost, { type: "structure.addPost", payload: { id, levelId, position: { x, y: 0 } } });
    const issues = validateStructure(withPost);
    expect(issues.some((i) => i.id.includes("struct.beam.span"))).toBe(false);
  });

  it("counts an intermediate load-bearing wall as beam support", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = empty;
    for (const [id, x] of [["wall_start", 0], ["wall_mid", 3000], ["wall_end", 6000]] as const) {
      model = reduce(model, {
        type: "architecture.addWall",
        payload: {
          id,
          levelId,
          a: { x, y: -500 },
          b: { x, y: 500 },
          thicknessMm: 200,
          wallRole: "internal",
          isLoadBearing: true,
        },
      });
    }
    model = reduce(model, {
      type: "structure.addBeam",
      payload: { id: "beam_on_walls", levelId, a: { x: 0, y: 0 }, b: { x: 6000, y: 0 } },
    });

    const issues = validateStructure(model);
    expect(issues.some((issue) => issue.id === "struct.beam.span.beam_on_walls")).toBe(false);
    expect(issues.some((issue) => issue.id === "struct.beam.support.beam_on_walls")).toBe(false);
  });

  it("cannot hold a beam with a floating end: the importer leaves it out and says so, even if a bearing wall supports its middle", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = empty;
    for (const [id, x] of [["wall_start", 0], ["wall_mid", 3000]] as const) {
      model = reduce(model, { type: "architecture.addWall", payload: { id, levelId, a: { x, y: -500 }, b: { x, y: 500 }, thicknessMm: 200, wallRole: "internal", isLoadBearing: true } });
    }
    model = reduce(model, { type: "structure.addBeam", payload: { id: "floating_beam", levelId, a: { x: 0, y: 0 }, b: { x: 6000, y: 0 } } });
    const made = importHouse({ ...model });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.history.losses.filter((l) => l.code === "beam.end-unsupported").map((l) => l.at)).toEqual(["elements/floating_beam"]);
    expect(Object.keys(made.history.head.beams)).toEqual([]);
    expect(validateStructure(model).some((i) => i.id === "struct.beam.support.floating_beam")).toBe(false);
  });
});

describe("lintel confirmation", () => {
  it("accepts a header sized for the opening, and flags one too shallow or without bearing", () => {
    const sized = bearingWallWithWideDoor({ material: "lvl", depthMm: 300, bearingMm: 150 });
    const ids = validateStructure(sized).map((i) => i.id);
    expect(ids).not.toContain("struct.wall.opening.g_n");
    expect(ids).not.toContain("struct.wall.lintel.wide_door");
    const shallow = bearingWallWithWideDoor({ material: "timber", depthMm: 90, bearingMm: 40 });
    const issue = validateStructure(shallow).find((i) => i.id === "struct.wall.lintel.wide_door");
    expect(issue?.severity).toBe("error");
    expect(issue?.message).toContain("too shallow");
    expect(issue?.message).toContain("bears 40 mm");
  });

  it("blocks a wide opening without a modeled lintel member", () => {
    const issues = validateStructure(bearingWallWithWideDoor());
    const hit = issues.find((i) => i.id === "struct.wall.opening.g_n");
    expect(hit).toBeDefined();
    expect(hit!.severity).toBe("error");
    expect(hit!.fix).toEqual({ type: "structure.autoFrame", payload: { levelId: hit!.levelId } });
    expect(hit!.message).toContain("unverified");
  });

  it("does not treat a plan-view beam as proof of lintel elevation or capacity", () => {
    const fixed = withElements(bearingWallWithWideDoor(), beamOf("lintel_beam", "lvl_g", { x: 1850, y: 0 }, { x: 4550, y: 0 }, 200, 100, "lvl"));
    const issue = validateStructure(fixed).find((i) => i.id === "struct.wall.opening.g_n");
    expect(issue?.severity).toBe("error");
    expect(issue?.suggestion).toContain("plan-view beam");
  });

  it("does not accept an opening tag as proof of a sized lintel", () => {
    const model = bearingWallWithWideDoor();
    const tagged = reduce(model, { type: "element.update", payload: { id: "wide_door", patch: { tags: ["structure:lintel:steel"] } } });
    expect(validateStructure(tagged).some((i) => i.id === "struct.wall.opening.g_n")).toBe(true);
  });
});

describe("upper post load path", () => {
  it("blocks an upper-storey post with no support below", () => {
    const model = withElements(framedHouse(), { id: "floating_post", kind: "post", systemId: "structure", levelId: "lvl_u", position: { x: 2000, y: 1500 }, sizeMm: 140, heightMm: 2700, material: "timber" });
    expect(validateStructure(model).find((issue) => issue.id === "struct.loadpath.post.floating_post")?.severity).toBe("error");
  });
});
