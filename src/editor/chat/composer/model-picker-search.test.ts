import { describe, expect, it } from "vitest";
import { scoreModelPickerSearch } from "./model-picker-search";

const model = {
  driverKind: "claude",
  providerDisplayName: "Claude",
  name: "Claude Sonnet 5",
};

describe("T3 model picker search", () => {
  it("matches provider names and fuzzy model names", () => {
    expect(scoreModelPickerSearch(model, "claude")).not.toBeNull();
    expect(scoreModelPickerSearch(model, "sonet")).not.toBeNull();
    expect(scoreModelPickerSearch(model, "grok")).toBeNull();
  });

  it("boosts favorite models", () => {
    expect(scoreModelPickerSearch({ ...model, isFavorite: true }, "sonnet")!)
      .toBeLessThan(scoreModelPickerSearch(model, "sonnet")!);
  });
});
