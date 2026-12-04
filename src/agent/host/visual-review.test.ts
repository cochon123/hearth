import { describe, expect, it } from "vitest";
import type { HearthModelInfo } from "@/agent/contracts";
import { latestVisualReviewModel, parseVisualReview } from "./visual-review";

function model(id: string, supportsImages = true): HearthModelInfo {
  return {
    id,
    displayName: id,
    description: "",
    efforts: ["high"],
    defaultEffort: "high",
    supportsImages,
    isDefault: false,
    hidden: false,
  };
}

describe("independent visual review", () => {
  it("chooses the newest Sol that can see pictures", () => {
    expect(latestVisualReviewModel([
      model("gpt-6-sol", false),
      model("gpt-5.6-sol"),
      model("gpt-6-astra"),
    ])).toBe("gpt-5.6-sol");
    expect(latestVisualReviewModel([model("gpt-5.6-sol"), model("gpt-6-sol")])).toBe("gpt-6-sol");
  });

  it("accepts an empty finding list and rejects invalid picture references", () => {
    expect(parseVisualReview('{"problems":[]}', 2)).toEqual([]);
    expect(parseVisualReview('{"problems":[{"imageIndex":1,"problem":" Door swing blocks the hall "}]}', 2))
      .toEqual([{ imageIndex: 1, problem: "Door swing blocks the hall" }]);
    expect(() => parseVisualReview('{"problems":[{"imageIndex":2,"problem":"Bad"}]}', 2)).toThrow();
    expect(() => parseVisualReview('{"message":"Looks fine"}', 2)).toThrow();
  });
});
