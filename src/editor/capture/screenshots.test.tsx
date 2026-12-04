import { afterEach, describe, expect, it } from "vitest";
import { useExploreStore } from "@/explore/store";
import {
  captureActivePicture,
  capturePlanPicture,
  captureThreePicture,
  findPlanSvg,
  findThreeCanvas,
  fitWithin,
} from "./screenshots";

afterEach(() => {
  document.body.innerHTML = "";
  useExploreStore.getState().registerCapture(null);
});

describe("fitWithin", () => {
  it("keeps small pictures untouched", () => {
    expect(fitWithin(800, 600, 1024)).toEqual({ width: 800, height: 600 });
  });

  it("scales the longest edge down", () => {
    expect(fitWithin(2000, 1000, 1024)).toEqual({ width: 1024, height: 512 });
    expect(fitWithin(500, 2000, 1024)).toEqual({ width: 256, height: 1024 });
  });

  it("never collapses to zero", () => {
    expect(fitWithin(0, 0, 1024)).toEqual({ width: 0, height: 0 });
    expect(fitWithin(10000, 1, 1024)).toEqual({ width: 1024, height: 1 });
  });
});

describe("findPlanSvg", () => {
  it("ignores decorative SVGs without the plan marker", () => {
    document.body.innerHTML =
      '<div data-hearth-canvas><svg width="96" height="96"></svg><button><svg width="14" height="14"></svg></button></div>';
    expect(findPlanSvg()).toBeNull();
  });

  it("finds the plan SVG among decoys", () => {
    document.body.innerHTML =
      '<div data-hearth-canvas><svg width="96" height="96"></svg><svg data-plan-theme="dark" width="800" height="600"></svg></div>';
    const svg = findPlanSvg();
    expect(svg?.getAttribute("data-plan-theme")).toBe("dark");
  });

  it("returns null outside the canvas shell", () => {
    document.body.innerHTML = '<svg data-plan-theme="dark"></svg>';
    expect(findPlanSvg()).toBeNull();
  });
});

describe("findThreeCanvas", () => {
  it("skips the walkthrough canvas inside the same shell", () => {
    document.body.innerHTML =
      '<div data-hearth-canvas data-hearth-explore><div data-hearth-explore-root><canvas id="walk" width="800" height="600"></canvas></div><canvas id="model" width="640" height="480"></canvas></div>';
    expect(findThreeCanvas()?.id).toBe("model");
  });

  it("does not treat a lone walkthrough canvas as the 3D view", () => {
    document.body.innerHTML =
      '<div data-hearth-canvas data-hearth-explore><div data-hearth-explore-root><canvas id="walk" width="800" height="600"></canvas></div></div>';
    expect(findThreeCanvas()).toBeNull();
  });
});

describe("walkthrough pictures", () => {
  it("pictures the walkthrough when that view is showing", async () => {
    document.body.innerHTML = '<div data-hearth-canvas data-hearth-explore></div>';
    useExploreStore.getState().registerCapture(async () => "data:image/jpeg;base64,abc");
    const shot = await captureActivePicture(10, 0);
    expect(shot?.view).toBe("explore");
    expect(shot?.label).toBe("Walkthrough picture");
  });
});

describe("capture fallbacks", () => {
  it("resolves null without waiting when nothing is on screen", async () => {
    await expect(capturePlanPicture(10, 0)).resolves.toBeNull();
    await expect(captureThreePicture(0)).resolves.toBeNull();
    await expect(captureActivePicture(10, 0)).resolves.toBeNull();
  });
});
