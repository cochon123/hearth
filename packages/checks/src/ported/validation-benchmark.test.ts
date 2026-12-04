import { describe, expect, it } from "vitest";
import benchmark from "./fixtures/validation-cases.json";
import { createEmptyHouse } from "@/core/samples/empty";
import { buildSampleHouse } from "@/systems/sample";
import type { HouseModel } from "@/core/model/types";
import { validateArchitecture } from "./helpers";
import { validateSpatialCoordination } from "./helpers";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { describeArchitectureCommands } from "@/systems/architecture/describe";
import type { CommandTypeMap } from "@/core/commands/types";
import type { ZodType } from "zod";

interface BenchmarkCase {
  id: string;
  form: string;
  scope: string;
  description: string;
  levels: HouseModel["levels"];
  rooms: {
    id: string;
    levelId: string;
    roomType: "living" | "dining" | "kitchen" | "bedroom" | "study" | "stair" | "other";
    tags?: string[];
    polygon: { x: number; y: number }[];
  }[];
  walls?: {
    id: string;
    levelId: string;
    a: { x: number; y: number };
    b: { x: number; y: number };
    wallRole: "external" | "internal" | "partition";
  }[];
  windows?: {
    id: string;
    levelId: string;
    wallId: string;
    offsetMm: number;
    widthMm: number;
    heightMm: number;
    sillHeightMm: number;
  }[];
  doors?: {
    id: string;
    levelId: string;
    wallId: string;
    offsetMm: number;
    widthMm: number;
  }[];
  roofs?: {
    id: string;
    levelId: string;
    polygon: { x: number; y: number }[];
  }[];
  expectedCodes: string[];
}

const cases = benchmark.cases as BenchmarkCase[];

function makeHouse(fixture: BenchmarkCase): HouseModel {
  const base = createEmptyHouse("2026-09-23T00:00:00.000Z");
  const elements: HouseModel["elements"] = {};

  for (const room of fixture.rooms) {
    elements[room.id] = {
      id: room.id,
      kind: "room",
      systemId: "architecture",
      levelId: room.levelId,
      name: room.id,
      roomType: room.roomType,
      tags: room.tags,
      polygon: room.polygon,
    };
  }
  for (const wall of fixture.walls ?? []) {
    elements[wall.id] = {
      id: wall.id,
      kind: "wall",
      systemId: "architecture",
      levelId: wall.levelId,
      name: wall.id,
      a: wall.a,
      b: wall.b,
      thicknessMm: 200,
      heightMm: 2700,
      isLoadBearing: false,
      wallRole: wall.wallRole,
    };
  }
  for (const window of fixture.windows ?? []) {
    elements[window.id] = {
      id: window.id,
      kind: "window",
      systemId: "architecture",
      levelId: window.levelId,
      name: window.id,
      wallId: window.wallId,
      offsetMm: window.offsetMm,
      widthMm: window.widthMm,
      heightMm: window.heightMm,
      sillHeightMm: window.sillHeightMm,
    };
  }
  for (const door of fixture.doors ?? []) {
    elements[door.id] = {
      id: door.id,
      kind: "door",
      systemId: "architecture",
      levelId: door.levelId,
      name: door.id,
      wallId: door.wallId,
      offsetMm: door.offsetMm,
      widthMm: door.widthMm,
      heightMm: 2100,
      swing: "left",
      doorType: "single",
    };
  }
  for (const roof of fixture.roofs ?? []) {
    elements[roof.id] = {
      id: roof.id,
      kind: "roof",
      systemId: "architecture",
      levelId: roof.levelId,
      name: roof.id,
      polygon: roof.polygon,
      pitchDeg: 22.5,
      roofType: "hip",
    };
  }

  return { ...base, levels: fixture.levels, elements };
}

describe("architecture validation benchmark", () => {
  for (const fixture of cases.filter((entry) => entry.scope !== "completion-gate-only")) {
    it(`${fixture.id}: ${fixture.description}`, () => {
      const issues = validateArchitecture(makeHouse(fixture));
      const errorCodes = issues
        .filter((issue) => issue.severity === "error" && (fixture.scope === "all" || issue.code === fixture.scope))
        .map((issue) => issue.code ?? issue.id.split(".").slice(0, 3).join("."))
        .filter((code, index, all) => all.indexOf(code) === index)
        .sort();
      expect(errorCodes).toEqual([...fixture.expectedCodes].sort());
    });
  }

  it("flags a stepped lower floor that has no roof over its exposed area", () => {
    const fixture = cases.find((entry) => entry.id === "setback-upper-floor-without-roof");
    expect(validateArchitecture(makeHouse(fixture!)).some((issue) => issue.code === "arch.envelope.uncovered" && issue.elementIds.includes("lower-living"))).toBe(true);
  });

  it("keeps seeded plumbing fixtures clear of the sample's fixed door swings", () => {
    const issues = validateSpatialCoordination(buildSampleHouse()).filter(
      (issue) => issue.code === "arch.spatial.door-swing-fixed" && issue.severity === "error",
    );
    expect(issues).toEqual([]);
  });

  it("allows an intentional open-to-sky room tag through the agent room command", () => {
    const command = describeArchitectureCommands().find((entry) => entry.type === "architecture.addRoom");
    expect(command).toBeDefined();
    const payload = {
      levelId: "level",
      name: "Patio",
      roomType: "other" as const,
      polygon: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 3000 }],
      tags: ["envelope:open-to-sky"],
    };
    expect((command!.payloadSchema as ZodType).safeParse(payload).success).toBe(true);
    const reduce = createReduce(architectureCommands);
    const model = createEmptyHouse();
    const tagged = reduce(model, {
      type: "architecture.addRoom",
      payload: {
        ...payload,
        id: "patio",
        levelId: model.levels[0]!.id,
      } satisfies CommandTypeMap["architecture.addRoom"],
    });
    expect(tagged.elements.patio?.tags).toEqual(["envelope:open-to-sky"]);
  });
});
