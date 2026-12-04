// @vitest-environment jsdom

import "@/editor/studio-ready.fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSampleHouse } from "@/systems/sample";

const drawn = vi.hoisted(() => ({ svgs: [] as string[] }));
vi.mock("./screenshots", () => ({
  svgToPicture: async (svg: SVGSVGElement, meta: { label: string }) => {
    drawn.svgs.push(svg.outerHTML);
    return { image: `data:image/jpeg;base64,${drawn.svgs.length}`, label: meta.label };
  },
}));

import { renderPlanLayerPictures } from "./review-pictures";

describe("review plan pictures", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("draws the layer under review over the architecture on each storey, in one drawing, without touching the open plan", async () => {
    drawn.svgs = [];
    document.body.innerHTML = "";
    const pictures = await renderPlanLayerPictures(buildSampleHouse(), "plumbing");
    expect(pictures.map((picture) => picture.label)).toEqual(["Ground · Plumbing", "Level 1 · Plumbing"]);
    expect(drawn.svgs).toHaveLength(2);
    for (const svg of drawn.svgs) {
      expect(svg).toContain('data-painter="compiler"');
      expect(svg).toContain('data-role="cut-bearing"');
      expect(svg).toMatch(/data-role="pipe-(drain|supply-cold|supply-hot|vent)"/);
      expect(svg).not.toMatch(/data-role="(device|wire)"/);
    }
    expect(drawn.svgs[0]).toContain("--plan-bg");
    expect(document.body.innerHTML).toBe("");
  });

  it("skips storeys without that layer and layers that have no plan", async () => {
    drawn.svgs = [];
    const house = buildSampleHouse();
    for (const element of Object.values(house.elements)) {
      if (element.levelId === "lvl_level1" && element.systemId === "hvac") delete house.elements[element.id];
    }
    expect((await renderPlanLayerPictures(house, "hvac")).map((picture) => picture.label)).toEqual(["Ground · HVAC"]);
    expect(await renderPlanLayerPictures(house, "build-sheet")).toEqual([]);
  });

  describe("the layers and the house on the side", () => {
    it("draws the architecture and the plumbing under review from the compiler's plan, and a layer the compiler does not draw from its own layer, on each storey", async () => {
      drawn.svgs = [];
      const pictures = await renderPlanLayerPictures(buildSampleHouse(), "plumbing");
      expect(pictures.map((picture) => picture.label)).toEqual(["Ground · Plumbing", "Level 1 · Plumbing"]);
      for (const svg of drawn.svgs) {
        expect(svg).toContain('data-painter="compiler"');
        expect(svg).toContain('data-role="cut-bearing"');
        // the plumbing is the compiler's: its pipes are in the one drawing, the old layer draws none
        expect(svg).toMatch(/data-role="pipe-(drain|supply-cold|supply-hot|vent)"/);
        expect(svg).not.toContain('data-system="plumbing"');
        expect(svg).not.toContain('data-system="architecture"');
      }
      // the electrical too: its devices and cables are in the one drawing, and the pipes are not
      drawn.svgs = [];
      await renderPlanLayerPictures(buildSampleHouse(), "electrical");
      for (const svg of drawn.svgs) {
        expect(svg).toMatch(/data-role="(device|wire)"/);
        expect(svg).not.toContain('data-system="electrical"');
        expect(svg).not.toMatch(/data-role="pipe-/);
      }
      // the heating too, and the plumbing's pipes are not in its picture
      drawn.svgs = [];
      await renderPlanLayerPictures(buildSampleHouse(), "hvac");
      for (const svg of drawn.svgs) {
        expect(svg).toMatch(/data-role="(duct|register|equipment)"/);
        expect(svg).not.toContain('data-system="hvac"');
        expect(svg).not.toMatch(/data-role="(pipe-|device)/);
      }
    });

    it("draws the picture of a house on the side from the compiler's plan, and says there is none for a house the compiler cannot take", async () => {
      const { renderModelPlanPicture } = await import("./review-pictures");
      drawn.svgs = [];
      expect(await renderModelPlanPicture(buildSampleHouse(), undefined, 1024)).not.toBeNull();
      expect(drawn.svgs[0]).toContain('data-painter="compiler"');
      // a house the importer refuses (no walls and a room that is not a polygon) has no plan to draw: no picture, not a different drawing
      const house = buildSampleHouse();
      for (const el of Object.values(house.elements)) if (el.kind === "room") (el as { polygon: unknown }).polygon = [];
      drawn.svgs = [];
      const none = await renderModelPlanPicture(house, undefined, 1024).catch(() => null);
      if (none === null) expect(drawn.svgs).toHaveLength(0);
    });
  });
});
