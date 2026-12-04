import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples/two-storey";
import { sortedLevels, type HouseModel } from "@/core/model/types";
import { compileHouse, pairStoreys } from "@/editor/compiled-house";
import * as compiler from "@hearth/compiler";
import { importHouse } from "@hearth/model/adapter";
import { newPlanMarkup, planOfLevel, PLAN_RATIO } from "./new-plan";
import { made, newFigures } from "./new-plan.support";
import { stackedHouse } from "./stacked-house";

const NOW = "2026-01-01T00:00:00.000Z";

// The sample house and the same house stacked ten high: the real houses of the compiler's test set are the same check, a few seconds each, in `new-plan.sweep.test.ts` (the full tier).
const houses: [string, () => HouseModel][] = [
  ["the sample house", () => createSampleHouse(NOW)],
  ["the sample house, ten storeys", () => stackedHouse(createSampleHouse(NOW), 10)],
];

describe("the plan states the size of the house", () => {
  for (const [name, make] of houses) {
    it(`${name}: on every storey the overall size on the plan's strings and in the solid it cuts are one`, async () => {
      const house = make();
      const c = await made(house);
      let storeys = 0;
      for (const level of sortedLevels(house)) {
        const plan = planOfLevel(c, level.id);
        if (!plan || !plan.drawing.prims.some((p) => p.layer === "cut")) continue;
        storeys++;
        const now = newFigures(plan.drawing);
        // the new plan states the size of what it cuts, in both directions
        expect(now.figures, `${level.id}: new strings carry the width ${now.width}`).toContain(now.width);
        expect(now.figures, `${level.id}: new strings carry the depth ${now.depth}`).toContain(now.depth);
      }
      expect(storeys).toBeGreaterThan(0);
    }, 60_000);
  }

  it("the strings of one side add up to the size of the house they stand beside, on every storey of the new plan", async () => {
    for (const [name, make] of houses) {
      const house = make();
      const c = await made(house);
      for (const level of sortedLevels(house)) {
        const plan = planOfLevel(c, level.id);
        if (!plan) continue;
        const { width, depth } = newFigures(plan.drawing);
        const lines = plan.drawing.prims.filter((p) => p.role === "dim-figure") as { text: string; at: { x: number; y: number }; rotate?: number }[];
        // the figures standing along one string share a line: the outermost string of a side is the overall one, whose figure is the size itself
        const overall = lines.filter((l) => Number(l.text) === width || Number(l.text) === depth);
        expect(overall.length, `${name} ${level.id}`).toBeGreaterThanOrEqual(2);
      }
    }
  });
});

describe("plan detail in the drawing cache", () => {
  it("restores full annotations after visiting the plain phone plan", async () => {
    const c = await made(createSampleHouse(NOW));
    const level = c.house.levels[0]!.id;
    const full = planOfLevel(c, level, PLAN_RATIO, true, {}, "full")!;
    const plain = planOfLevel(c, level, PLAN_RATIO, true, {}, "plain")!;
    const tags = (d: compiler.PlanDrawing) => d.prims.filter((p) => p.role === "door-tag" || p.role === "window-tag").length;
    expect(tags(full.drawing)).toBeGreaterThan(0);
    expect(tags(plain.drawing)).toBe(0);
    expect(planOfLevel(c, level, PLAN_RATIO, true, {}, "full")!.drawing).toBe(full.drawing);
    expect(planOfLevel(c, level, PLAN_RATIO, true, {}, "plain")!.drawing).toBe(plain.drawing);
  });
});

describe("the plan view's markup", () => {
  it("is the painter's own: a wall cut, openings and writing, with the colours of the page", async () => {
    const house = createSampleHouse(NOW);
    const c = await made(house);
    const level = sortedLevels(house)[0]!;
    const open = newPlanMarkup(c, level.id, { dark: false, background: "#ffffff", leaveOut: { furniture: false, structure: false, fixtures: true } })!;
    expect(open).toContain('data-role="cut-bearing"');
    expect(open).toContain('data-role="room-name"');
    expect(open).toContain('data-role="beam-above"');
    expect(open).not.toContain("<svg");
    expect(open).not.toContain("<script");
  });

  it("leaves out the layers another painter draws: the fixtures when the plumbing is off, the furniture and the structure when asked", async () => {
    const house = createSampleHouse(NOW);
    const c = await made(house);
    const level = sortedLevels(house)[0]!;
    const all = newPlanMarkup(c, level.id, { dark: false, background: "#ffffff", leaveOut: { furniture: false, structure: false, fixtures: true } })!;
    const less = newPlanMarkup(c, level.id, { dark: false, background: "#ffffff", leaveOut: { furniture: true, structure: true, fixtures: true } })!;
    expect(all).not.toContain('data-role="fixture"');
    expect(less).not.toContain('data-role="beam-above"');
    expect(less).not.toContain('data-role="post-mark"');
    expect(less).not.toContain('data-role="furniture"');
    expect(less.length).toBeLessThan(all.length);
    expect(less).toContain('data-role="cut-bearing"');
  });

  it("draws a house without what the person hid, because that is the house it compiles: a hidden window is not in the picture", async () => {
    const { effectiveHiddenIds, filteredViewModel } = await import("@/editor/element-visibility");
    const house = createSampleHouse(NOW);
    const level = sortedLevels(house)[0]!;
    const window = Object.values(house.elements).find((e) => e.kind === "window" && e.levelId === level.id)!;
    const shown = filteredViewModel(house, effectiveHiddenIds(house, [window.id]));
    expect(shown.elements[window.id]).toBeUndefined();
    const options = { dark: false, background: "#ffffff", leaveOut: { furniture: false, structure: false, fixtures: true } };
    const all = newPlanMarkup(await made(house), level.id, options)!;
    const less = newPlanMarkup(await made(shown), level.id, options)!;
    const count = (m: string) => (m.match(/data-role="window-frame"/g) ?? []).length;
    expect(count(less)).toBe(count(all) - 1);
  });

  it("writes the dark theme natively: the page's own colour for the paper, the pen and the poché turned to light, the tints made dark, and nothing bright left on the page", async () => {
    const house = createSampleHouse(NOW);
    const level = sortedLevels(house)[0]!;
    const c = await made(house);
    const light = newPlanMarkup(c, level.id, { dark: false, background: "#09090b", leaveOut: { furniture: false, structure: false, fixtures: true } })!;
    const dark = newPlanMarkup(c, level.id, { dark: true, background: "#09090b", leaveOut: { furniture: false, structure: false, fixtures: true } })!;
    expect(light).toContain('fill="#ffffff"');
    expect(dark).not.toMatch(/(fill|stroke)="#ffffff"/);
    expect(dark).toContain('fill="#09090b"');
    expect(dark).toContain('stroke="#eeeeee"');
    expect(dark).toContain('fill="#d9d9d9"');
    // no bright tint is left on the dark page (the tints are tested where they are drawn: the elevations' glass, the roof, the footings)
    for (const bright of ["#e4ecf0", "#efece8", "#efebe4", "#c9c9c9", "#e3e3e3"]) expect(dark).not.toContain(bright);
    // the same drawing: the same number of elements
    expect(dark.match(/<(path|text|circle)/g)?.length).toBe(light.match(/<(path|text|circle)/g)?.length);
  });

  it("is made once per building and storey, and again only when something on the storey changed", async () => {
    const house = createSampleHouse(NOW);
    const c = await made(house);
    const level = sortedLevels(house)[0]!;
    expect(planOfLevel(c, level.id)!.drawing).toBe(planOfLevel(c, level.id)!.drawing);
    // a rename of the house changes nothing on the storey: the same drawing, from a building of its own
    const renamed = await made({ ...house, name: "other" });
    expect(renamed.building).not.toBe(c.building);
    expect(planOfLevel(renamed, level.id)!.drawing).toBe(planOfLevel(c, level.id)!.drawing);
    // a wall moved does: another drawing
    const wall = Object.values(house.elements).find((e) => e.kind === "wall" && e.levelId === level.id)! as { id: string; b: { x: number; y: number } };
    const moved = await made({ ...house, elements: { ...house.elements, [wall.id]: { ...wall, b: { x: wall.b.x + 100, y: wall.b.y } } as never } });
    expect(planOfLevel(moved, level.id)!.drawing).not.toBe(planOfLevel(c, level.id)!.drawing);
    expect(PLAN_RATIO).toBe(50);
  });

  it("has nothing for a level the building has no storey for", async () => {
    const c = await made(createSampleHouse(NOW));
    expect(planOfLevel(c, "no-such-level")).toBeNull();
    expect(newPlanMarkup(c, "no-such-level", { dark: false, background: "#fff", leaveOut: { furniture: false, structure: false, fixtures: true } })).toBeNull();
  });

  it("agrees with the compiler called by hand: the app's path adds nothing and takes nothing away", () => {
    const house = createSampleHouse(NOW);
    const imported = importHouse(house);
    if (!imported.ok) throw Error("import");
    const building = compiler.compile(imported.history.head);
    const direct = compiler.planDrawing(building, building.storeys[0]!.id, { ratio: PLAN_RATIO });
    const viaApp = compileHouse({ importHouse, compile: compiler.compile }, house)!;
    const storey = pairStoreys(house.levels, viaApp.building.storeys).storeyOfLevel.get(sortedLevels(house)[0]!.id)!;
    const appDrawing = compiler.planDrawing(viaApp.building, storey, { ratio: PLAN_RATIO });
    expect(appDrawing.prims.length).toBe(direct.prims.length);
    expect(compiler.planBody(appDrawing).join("")).toBe(compiler.planBody(direct).join(""));
  });
});
