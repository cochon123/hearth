import { describe, expect, it } from "vitest";
import { DEFAULT_ISSUES_HEIGHT } from "@/editor/persistence";
import { ISSUES_COLLAPSE_PX, resizeIssuesPanel } from "./issues-resize";

describe("plan-check resize", () => {
  it("opens from the collapsed bar when dragged up past the collapse line", () => {
    const opened = resizeIssuesPanel({
      expanded: false,
      startHeight: DEFAULT_ISSUES_HEIGHT,
      startY: 400,
      clientY: 400 - (ISSUES_COLLAPSE_PX + 20),
    });
    expect(opened.expanded).toBe(true);
    expect(opened.height).toBeGreaterThanOrEqual(ISSUES_COLLAPSE_PX);
  });

  it("stays closed for a short upward drag", () => {
    const still = resizeIssuesPanel({
      expanded: false,
      startHeight: 200,
      startY: 400,
      clientY: 390,
    });
    expect(still.expanded).toBe(false);
    expect(still.height).toBe(200);
  });

  it("collapses when dragged down, keeping the height from before the drag", () => {
    const closed = resizeIssuesPanel({
      expanded: true,
      startHeight: 200,
      startY: 400,
      clientY: 400 + 200,
    });
    expect(closed.expanded).toBe(false);
    expect(closed.height).toBe(200);
  });

  it("resizes while open", () => {
    const taller = resizeIssuesPanel({
      expanded: true,
      startHeight: 144,
      startY: 400,
      clientY: 300,
    });
    expect(taller.expanded).toBe(true);
    expect(taller.height).toBe(244);
  });
});
