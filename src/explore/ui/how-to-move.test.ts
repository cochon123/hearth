import { describe, expect, it } from "vitest";
import { gettingAround, openingTips } from "./how-to-move";

const FORBIDDEN = /\b(mouse capture|pointer|cursor|hotkey|keybind|raycast|viewport)\b/i;

describe("how to move", () => {
  it("never tells a finger to move the mouse, or a mouse to use footprints", () => {
    expect(openingTips("touch", true).join(" ")).not.toMatch(/mouse|Esc|W A S D/);
    expect(openingTips("drag", true).join(" ")).not.toMatch(/footprints|Esc/);
  });

  it("gives every hand look, walk and go lines in plain words", () => {
    for (const hand of ["touch", "drag", "capture"] as const) {
      const lines = gettingAround(hand);
      expect(lines.length).toBeGreaterThanOrEqual(3);
      for (const line of lines) expect(line.text).not.toMatch(FORBIDDEN);
    }
  });

  it("only mentions a trackpad pinch where one arrives", () => {
    expect(openingTips("drag", true).join(" ")).toMatch(/pinch/);
    expect(openingTips("drag", false).join(" ")).not.toMatch(/pinch/);
  });
});
