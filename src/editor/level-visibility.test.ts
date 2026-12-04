import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples/two-storey";
import { levelDrawState, storeyForFocus } from "./level-visibility";

describe("level visibility", () => {
  const house = createSampleHouse("2026-01-01T00:00:00.000Z");
  const ground = house.levels.find((level) => level.order === 0)!;
  const upper = house.levels.find((level) => level.order === 1)!;

  it("isolates a floor by hiding lids and every other storey", () => {
    expect(levelDrawState(false, ground.order, ground.order)).toEqual({
      visible: true,
      opacity: 1,
      showRoofs: false,
    });
    expect(levelDrawState(false, upper.order, ground.order)).toEqual({
      visible: false,
      opacity: 0,
      showRoofs: false,
    });
    expect(levelDrawState(false, ground.order, upper.order)).toEqual({
      visible: false,
      opacity: 0,
      showRoofs: false,
    });
  });

  it("shows the complete house when All is on", () => {
    expect(levelDrawState(true, ground.order, ground.order)).toEqual({
      visible: true,
      opacity: 1,
      showRoofs: true,
    });
    expect(levelDrawState(true, upper.order, ground.order)).toEqual({
      visible: true,
      opacity: 1,
      showRoofs: true,
    });
  });
});

describe("storey for a focus", () => {
  const elements = {
    a: { levelId: "ground" },
    b: { levelId: "upper" },
    c: { levelId: "upper" },
    d: { levelId: "basement" },
    site: {},
  };
  const levels = ["basement", "ground", "upper"];

  it("keeps the storey on screen while it holds any focused part", () => {
    expect(storeyForFocus(elements, levels, ["a", "b", "c"], "ground")).toBeNull();
  });

  it("moves to the storey holding most of the focused parts", () => {
    expect(storeyForFocus(elements, levels, ["b", "c", "d"], "ground")).toBe("upper");
    expect(storeyForFocus(elements, levels, ["d"], "upper")).toBe("basement");
  });

  it("stays put for parts it cannot place on a storey", () => {
    expect(storeyForFocus(elements, levels, ["site", "missing"], "ground")).toBeNull();
    expect(storeyForFocus({ x: { levelId: "gone" } }, levels, ["x"], "ground")).toBeNull();
  });
});
