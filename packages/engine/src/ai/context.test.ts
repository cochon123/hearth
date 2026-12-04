// This test checks a whole house: the architecture check reads the compiler's building, which the checks package gives the engine.
import "@hearth/checks";
import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples/two-storey";
import { summarizeModel } from "./context";

describe("summarizeModel", () => {
  it("stays under the token bound for the sample house", () => {
    const house = createSampleHouse();
    const text = summarizeModel(house);
    expect(text.length).toBeLessThanOrEqual(6000 * 4);
    expect(text).toContain("Willow Street");
    expect(text).toContain("Kitchen");
    expect(text).toContain("Living");
    const parsed = JSON.parse(text) as { finishSchedule?: string };
    expect(parsed.finishSchedule?.length).toBeGreaterThan(0);
  });

  it("says when the editor's plan check is still running", () => {
    const house = createSampleHouse();
    const checking = JSON.parse(summarizeModel(house, { issues: [], issuesChecking: true }));
    expect(checking.issuesChecking).toMatch(/house_validate/);
    expect(JSON.parse(summarizeModel(house, { issues: [] })).issuesChecking).toBeUndefined();
  });

  it("truncates deterministically when the budget is tiny", () => {
    const house = createSampleHouse();
    const a = summarizeModel(house, { maxTokens: 80 });
    const b = summarizeModel(house, { maxTokens: 80 });
    expect(a).toBe(b);
    expect(a.length).toBeLessThanOrEqual(80 * 4);
  });

  it("tells the design partner where the house stands and which rules apply", () => {
    const house = { ...createSampleHouse(), settings: { location: { country: "FR", region: "Lyon" } } };
    const parsed = JSON.parse(summarizeModel(house)) as { house: { settings: Record<string, string> } };
    expect(parsed.house.settings.location).toBe("Lyon, France");
    expect(parsed.house.settings.buildingRules).toContain("Eurocodes");
  });
});
