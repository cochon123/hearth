import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { formatSize } from "@/core/geometry/units";
import { runAllValidation } from "@/core/registry";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import type { Issue } from "@/core/validation/types";
import { ANALYSIS_SYSTEMS } from "@/systems/analysis-registry";
import { architectureCommands } from "@/systems/architecture/commands";
import { validateArchitecture } from "./helpers";
import { buildSampleHouse } from "@/systems/sample";

const reduce = createReduce(architectureCommands);

/** A bedroom with a door too narrow and too low, a small window, and no entry. */
function brokenHouse(): HouseModel {
  const empty = createEmptyHouse();
  const levelId = empty.levels[0]!.id;
  // The room is walled all round: the check reads the building the walls make.
  const corners = [{ x: 0, y: 0 }, { x: 2200, y: 0 }, { x: 2200, y: 2000 }, { x: 0, y: 2000 }];
  const names = ["ext_n", "ext_e", "ext_s", "ext_w"];
  let model = empty;
  corners.forEach((a, i) => {
    model = reduce(model, {
      type: "architecture.addWall",
      payload: { id: names[i]!, levelId, a, b: corners[(i + 1) % 4]!, thicknessMm: 200, wallRole: "external" },
    });
  });
  model = reduce(model, {
    type: "architecture.addRoom",
    payload: {
      id: "bed_1",
      levelId,
      name: "Bedroom",
      roomType: "bedroom",
      polygon: [{ x: 100, y: 100 }, { x: 2100, y: 100 }, { x: 2100, y: 1900 }, { x: 100, y: 1900 }],
    },
  });
  model = reduce(model, {
    type: "architecture.addDoor",
    payload: { id: "door_1", levelId, wallId: "ext_n", offsetMm: 400, widthMm: 600, heightMm: 1800, doorType: "single" },
  });
  return reduce(model, {
    type: "architecture.addWindow",
    payload: { id: "win_1", levelId, wallId: "ext_n", offsetMm: 1200, widthMm: 400, heightMm: 400, sillHeightMm: 1500 },
  });
}

function imperial(model: HouseModel): HouseModel {
  return { ...model, settings: { ...model.settings, units: "imperial" } };
}

const METRIC = /\d\s?(mm|m|m²|m³)(?![\w])/;

function text(issue: Issue): string {
  return [issue.title, issue.message, issue.suggestion, issue.fixLabel].filter(Boolean).join(" ");
}

describe("findings follow the house's units", () => {
  it("formats small sizes the way trades say them", () => {
    expect(formatSize(760)).toBe("760 mm");
    expect(formatSize(760, "imperial")).toBe('30"');
    expect(formatSize(38, "imperial")).toBe('1 1/2"');
    expect(formatSize(2032, "imperial")).toBe(`6'-8"`);
  });

  it("writes architecture findings in feet and inches for an imperial house", () => {
    const issues = validateArchitecture(imperial(brokenHouse()));
    const narrow = issues.find((i) => i.code === "arch.life.door.narrow");
    expect(narrow?.message).toContain('23 1/2"');
    expect(narrow?.suggestion).toContain('30"');
    expect(issues.find((i) => i.code === "arch.life.door.height")?.message).toContain(`5'-11"`);
    expect(issues.find((i) => i.code === "arch.life.daylight")?.message).toContain("ft²");
    expect(issues.find((i) => i.code === "arch.life.egress")?.suggestion).toContain("ft²");
    expect(issues.find((i) => i.code === "arch.life.entry.missing")?.message).toContain('31 1/2"');
  });

  it("keeps metric findings in millimetres and square metres", () => {
    const issues = validateArchitecture(brokenHouse());
    expect(issues.find((i) => i.code === "arch.life.door.narrow")?.message).toContain("600 mm");
    expect(issues.find((i) => i.code === "arch.life.daylight")?.message).toContain("m²");
  });

  it("leaves no metric length, area or volume in any finding of an imperial house", () => {
    for (const model of [brokenHouse(), buildSampleHouse()]) {
      const issues = runAllValidation(imperial(model), ANALYSIS_SYSTEMS);
      const metric = issues.filter((issue) => METRIC.test(text(issue))).map((issue) => `${issue.id}: ${text(issue)}`);
      expect(metric).toEqual([]);
    }
  });
});
