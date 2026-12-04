import { afterEach, describe, expect, it } from "vitest";
import { handViewBack, noteViewPressed, noteViewTouched, VIEW_HOLD_MS, viewFollowsAgent, viewTouchedAt } from "./view-hold";

describe("who moves the view", () => {
  afterEach(() => handViewBack());

  it("follows the design partner until the person touches the view", () => {
    expect(viewFollowsAgent(1_000)).toBe(true);
    noteViewTouched(1_000);
    expect(viewFollowsAgent(1_000 + VIEW_HOLD_MS - 1)).toBe(false);
    expect(viewFollowsAgent(1_000 + VIEW_HOLD_MS)).toBe(true);
  });

  it("hands the view back as soon as the person sends a message", () => {
    noteViewTouched(5_000);
    handViewBack();
    expect(viewFollowsAgent(5_001)).toBe(true);
  });
});

describe("a finger held on the view", () => {
  afterEach(() => handViewBack());

  it("keeps the view theirs while held, then for a minute after letting go", () => {
    noteViewPressed(7, true, 0);
    expect(viewFollowsAgent(10 * VIEW_HOLD_MS)).toBe(false);
    expect(viewTouchedAt()).toBe(Number.POSITIVE_INFINITY);
    noteViewPressed(7, false, 10 * VIEW_HOLD_MS);
    expect(viewFollowsAgent(11 * VIEW_HOLD_MS - 1)).toBe(false);
    expect(viewFollowsAgent(11 * VIEW_HOLD_MS)).toBe(true);
  });
});
