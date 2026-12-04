import { describe, expect, it } from "vitest";
import { buildDefaultHouse } from "@/systems/sample";
import { validatePlumbing } from "./helpers";

describe("plumbing placement", () => {
  it("keeps the default house clear of a fitting over a window", () => {
    expect(validatePlumbing(buildDefaultHouse("2026-10-23T00:00:00Z")).filter((i) => i.code === "plumbing.placement.window")).toEqual([]);
  });

  it("detects the shower/window conflict when the old window height is restored", () => {
    const model = structuredClone(buildDefaultHouse("2026-10-23T00:00:00Z")), window = model.elements.up_win_ensuite;
    if (window.kind !== "window") throw new Error("Expected ensuite window");
    window.sillHeightMm = 1500; window.heightMm = 700;
    expect(validatePlumbing(model)).toContainEqual(expect.objectContaining({ code: "plumbing.placement.window", elementIds: ["nas_up_ens_shower", "up_win_ensuite"] }));
  });
});
