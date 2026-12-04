import { describe, expect, it } from "vitest";
import {
  everyLayerHidden,
  hiddenLayerIds,
  isServiceLayer,
  isPlanLayerVisible,
  planLayerPaintOrder,
  planLayerRole,
} from "./layer-visibility";

describe("plan layer model", () => {
  it("paints inactive services under architecture context", () => {
    expect(planLayerPaintOrder("plumbing", "architecture")).toBeLessThan(
      planLayerPaintOrder("architecture", "architecture"),
    );
    expect(planLayerPaintOrder("plumbing", "plumbing")).toBeGreaterThan(
      planLayerPaintOrder("architecture", "plumbing"),
    );
    expect(planLayerRole("architecture", "hvac")).toBe("context");
    expect(planLayerRole("electrical", "hvac")).toBe("ghost");
  });

  it("honors hiddenSystemIds", () => {
    expect(
      isPlanLayerVisible({
        systemId: "hvac",
        hiddenSystemIds: ["hvac"],
      }),
    ).toBe(false);
  });

  it("notices when every switchable layer is off", () => {
    const ids = ["architecture", "furnishings", "finishes", "hvac", "build-sheet"];
    expect(everyLayerHidden(ids, ["architecture", "furnishings", "hvac"])).toBe(true);
    expect(everyLayerHidden(ids, ["architecture", "hvac"])).toBe(false);
    expect(everyLayerHidden(ids, [])).toBe(false);
  });

  describe("layers that follow the turn keep trades out of the way", () => {
    const systemIds = ["architecture", "furnishings", "structure", "plumbing", "electrical", "hvac", "finishes", "build-sheet"];
    const base = { systemIds, hiddenSystemIds: [], concernedSystemIds: [] };

    it("treats pipes, wires, ducts and framing as trades, not the house", () => {
      expect(systemIds.filter(isServiceLayer)).toEqual(["structure", "plumbing", "electrical", "hvac"]);
    });

    it("hides every trade by default and never the rooms or furniture", () => {
      expect(hiddenLayerIds({ ...base, layers: "what-the-turn-touched" })).toEqual(["structure", "plumbing", "electrical", "hvac"]);
    });

    it("shows a trade that is being worked on, picked or pointed at", () => {
      expect(hiddenLayerIds({ ...base, layers: "what-the-turn-touched", concernedSystemIds: ["plumbing"] })).toEqual([
        "structure",
        "electrical",
        "hvac",
      ]);
    });

    it("ignores the layer switches: there are none, and no way to ask for every trade at once", () => {
      expect(hiddenLayerIds({ ...base, layers: "what-the-turn-touched", hiddenSystemIds: ["architecture"] })).toEqual(["structure", "plumbing", "electrical", "hvac"]);
    });

    it("leaves chosen layers to the layer switches", () => {
      const hidden = ["hvac"];
      expect(hiddenLayerIds({ ...base, layers: "chosen", hiddenSystemIds: hidden })).toBe(hidden);
    });
  });
});
