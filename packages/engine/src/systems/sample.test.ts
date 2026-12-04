// This test checks a whole house: the architecture check reads the compiler's building, which the checks package gives the engine.
import "@hearth/checks";
import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { parseHouseModel } from "@/core/model/schema";
import { mergeCommandHandlers, runAllValidation } from "@/core/registry";
import { ENGINE_SYSTEMS } from "./analysis-registry";
import { buildDefaultHouse, buildSampleHouse } from "./sample";
import { drainNetwork, supplyNetwork } from "./plumbing/network";

function issueRule(id: string): string {
  const cut = id.lastIndexOf(".");
  return cut > 0 ? id.slice(0, cut) : id;
}

describe("buildSampleHouse", () => {
  it("seeds plumbing, electrical, HVAC, and furnishings onto the architecture sample", () => {
    const model = buildSampleHouse("2026-01-01T00:00:00.000Z");
    const systems = new Set(Object.values(model.elements).map((el) => el.systemId));
    expect(systems.has("architecture")).toBe(true);
    expect(systems.has("structure")).toBe(true);
    expect(systems.has("plumbing")).toBe(true);
    expect(systems.has("electrical")).toBe(true);
    expect(systems.has("hvac")).toBe(true);
    expect(systems.has("furnishings")).toBe(true);
    expect(parseHouseModel(JSON.parse(JSON.stringify(model))).id).toBe(model.id);
  });

  it("validates with zero errors", () => {
    const model = buildSampleHouse("2026-01-01T00:00:00.000Z");
    const issues = runAllValidation(model, ENGINE_SYSTEMS);
    const errors = issues.filter((i) => i.severity === "error");
    expect(errors).toEqual([]);
  });

  it("has no receptacle spacing warnings", () => {
    const model = buildSampleHouse("2026-01-01T00:00:00.000Z");
    const issues = runAllValidation(model, ENGINE_SYSTEMS);
    expect(issues.filter((i) => i.id.includes("electrical.receptacle.spacing"))).toEqual([]);
  });

  it("enriches findings with codes, titles, and next steps", () => {
    const model = buildSampleHouse("2026-01-01T00:00:00.000Z");
    const issues = runAllValidation(model, ENGINE_SYSTEMS);
    expect(issues.length).toBeGreaterThan(0);
    for (const issue of issues) {
      expect(issue.code).toBeTruthy();
      expect(issue.title).toBeTruthy();
      expect(issue.suggestion).toBeTruthy();
      expect(issue.groupKey).toBeTruthy();
    }
  });

  it("applying a seeded issue fix reduces that rule", () => {
    const reduce = createReduce(mergeCommandHandlers(ENGINE_SYSTEMS));
    const model = buildSampleHouse("2026-01-01T00:00:00.000Z");
    const issues = runAllValidation(model, ENGINE_SYSTEMS);
    for (const issue of issues.filter((i) => i.fix)) {
      const next = reduce(model, issue.fix!);
      const after = runAllValidation(next, ENGINE_SYSTEMS);
      const rule = issueRule(issue.id);
      const beforeCount = issues.filter((i) => issueRule(i.id) === rule).length;
      const afterCount = after.filter((i) => issueRule(i.id) === rule).length;
      const gone = !after.some((i) => i.id === issue.id);
      expect(
        gone || afterCount < beforeCount,
        `${issue.id} fix did not remove the issue or reduce “${rule}” (${beforeCount} → ${afterCount})`,
      ).toBe(true);
    }
  });
});

describe("buildDefaultHouse", () => {
  it("is the house people start from: every system checks clean, notes included", () => {
    const model = buildDefaultHouse("2026-01-01T00:00:00.000Z");
    // The showcase opens Plan Check on nothing to fix, not even a note.
    const issues = runAllValidation(model, ENGINE_SYSTEMS);
    expect(issues.map((i) => `${i.code}: ${i.message}`)).toEqual([]);
    expect(parseHouseModel(JSON.parse(JSON.stringify(model))).name).toBe("Not a Square");
  });

  it("carries its waste to the sewer, its vents to the roof and its water from the street", () => {
    const model = buildDefaultHouse("2026-01-01T00:00:00.000Z");
    const net = drainNetwork(model);
    for (const group of net.groups) expect(net.stackToSewer.get(group.id)).toBe(true);
    for (const info of net.fixtures.values()) expect(info.reaches, info.fixture.name).toBeTruthy();
    const water = supplyNetwork(model);
    for (const info of water.runs.values()) expect(info.sourced, info.run.name).toBe(true);
    const bathrooms = Object.values(model.elements).filter((el) => el.kind === "room" && (el as { roomType: string }).roomType === "bathroom");
    expect(bathrooms).toHaveLength(3);
  });
});
