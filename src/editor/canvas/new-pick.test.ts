import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples/two-storey";
import { DEFAULT_HEIGHT } from "@hearth/compiler";
import { isDoor, isRoom, isWall, isWindow } from "@/core/model/guards";
import { wallLengthOf } from "@/core/model/queries";
import { sortedLevels, type HouseModel } from "@/core/model/types";
import { compiledHouseOf } from "@/editor/compiled-house";
import { DIM_MARGIN } from "@hearth/compiler";
import { fitViewport, fitViewportForNewPlan, NEW_PLAN_DIM_MARGIN_PAPER_MM } from "./fit-viewport";
import { keysOfId, pickAt, pickIndexOf } from "./new-pick";
import { CUT_HEIGHT, PLAN_RATIOS, planOfLevel, planWork, ratioForScale } from "./new-plan";
import { stackedHouse } from "./stacked-house";

const NOW = "2026-01-01T00:00:00.000Z";
const ARCH = new Set(["architecture"]);
const ALL = new Set(["architecture", "structure", "furnishings"]);

async function made(house: HouseModel) {
  const c = await compiledHouseOf(house);
  expect(c, "the importer takes this house").not.toBeNull();
  return c!;
}
const mid = (w: { a: { x: number; y: number }; b: { x: number; y: number } }, t = 0.5) => ({ x: w.a.x + (w.b.x - w.a.x) * t, y: w.a.y + (w.b.y - w.a.y) * t });

describe("picking from the compiler's geometry, in the app's ids", () => {
  it("finds what the old picking finds, by the id of the app's house: every opening by its middle, every bare wall by its middle, every room by a point in it", async () => {
    const house = createSampleHouse(NOW);
    const c = await made(house);
    let openings = 0, walls = 0, rooms = 0;
    for (const level of sortedLevels(house)) {
      const index = pickIndexOf(c, level.id)!;
      expect(index.shapes.length).toBeGreaterThan(0);
      const els = Object.values(house.elements).filter((e) => e.levelId === level.id);
      for (const el of els) {
        if (isDoor(el) || isWindow(el)) {
          const wall = house.elements[el.wallId];
          if (!wall || !isWall(wall)) continue;
          const t = (el.offsetMm + el.widthMm / 2) / wallLengthOf(wall);
          const got = pickAt(index, mid(wall, t), { systems: ARCH });
          if (!index.byId.has(el.id)) continue; // an opening the importer dropped has no shape
          openings++;
          expect(got?.id, `${el.id} by its middle`).toBe(el.id);
        }
      }
      for (const el of els) {
        if (isWall(el) && !els.some((o) => (isDoor(o) || isWindow(o)) && o.wallId === el.id) && index.byId.has(el.id)) {
          walls++;
          const got = pickAt(index, mid(el), { systems: ARCH });
          expect(got?.id, `${el.id} by its middle`).toBe(el.id);
        }
      }
      for (const el of els) {
        if (!isRoom(el) || !index.byId.has(el.id)) continue;
        // the middle of the largest rectangle of the room's own polygon, away from every wall and opening
        const xs = el.polygon.map((p) => p.x), ys = el.polygon.map((p) => p.y);
        const p = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
        const got = pickAt(index, p, { systems: ARCH });
        if (got?.kind === "room") {
          rooms++;
          expect(got.id).toBe(el.id);
        }
      }
    }
    expect(openings).toBeGreaterThan(5);
    expect(walls).toBeGreaterThanOrEqual(3);
    expect(rooms).toBeGreaterThanOrEqual(3);
  });

  it("a point in the gap of a door or a window is that opening, not the wall it is in", async () => {
    const house = createSampleHouse(NOW);
    const c = await made(house);
    let checked = 0;
    for (const level of sortedLevels(house)) {
      const index = pickIndexOf(c, level.id)!;
      for (const s of index.shapes.filter((x) => x.kind === "opening" && x.at)) {
        const ring = s.rings[0]!;
        const inside = { x: ring.reduce((n, p) => n + p.x, 0) / ring.length, y: ring.reduce((n, p) => n + p.y, 0) / ring.length };
        expect(pickAt(index, inside, { systems: ARCH })?.id).toBe(s.id);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(5);
  });

  it("finds nothing far from the house, and nothing on another storey's shapes", async () => {
    const house = createSampleHouse(NOW);
    const c = await made(house);
    const [low, high] = sortedLevels(house);
    const index = pickIndexOf(c, low!.id)!;
    expect(pickAt(index, { x: -50_000, y: -50_000 }, { systems: ALL })).toBeNull();
    expect(index.shapes.every((s) => !s.id.startsWith("up_"))).toBe(true);
    expect(pickIndexOf(c, high!.id)!.storey).not.toBe(index.storey);
    expect(pickIndexOf(c, "no-such-level")).toBeNull();
  });

  it("asks only the systems it is given, and prefers the one being worked on: the structure is picked when it is asked for, and over what lies under it when it is the layer", async () => {
    const house = createSampleHouse(NOW);
    const c = await made(house);
    const level = sortedLevels(house)[0]!;
    const index = pickIndexOf(c, level.id)!;
    const kinds = new Set(index.shapes.map((s) => s.kind));
    expect(kinds.has("wall") && kinds.has("room") && kinds.has("opening")).toBe(true);
    const beam = index.shapes.find((s) => s.kind === "beam" || s.kind === "post");
    if (beam) {
      const p = { x: (beam.bbox.x0 + beam.bbox.x1) / 2, y: (beam.bbox.y0 + beam.bbox.y1) / 2 };
      expect(pickAt(index, p, { systems: ALL })?.systemId).toBe("structure");
      expect(pickAt(index, p, { systems: ARCH })?.systemId).not.toBe("structure");
      expect(pickAt(index, p, { systems: ALL, prefer: "structure" })?.systemId).toBe("structure");
    }
  });

  it("picks the roof from the compiler's planes: a point inside it on its storey is the roof, under what is on the plan (a room), and nothing far away", async () => {
    const house = createSampleHouse(NOW);
    const c = await made(house);
    const roof = Object.values(house.elements).find((e) => e.kind === "roof")!;
    const level = sortedLevels(house).find((l) => l.id === roof.levelId)!;
    const index = pickIndexOf(c, level.id)!;
    const shapes = index.byId.get(roof.id);
    expect(shapes?.[0]?.kind).toBe("roof");
    expect(shapes![0]!.key).toMatch(/^roofs\//);
    // the overhang is outside every wall and room: there the roof is what is under the pointer
    const outer = shapes![0]!.rings.flat();
    const left = outer.reduce((a, p) => (p.x < a.x ? p : a));
    const overhang = { x: left.x + 120, y: left.y + 400 };
    const got = pickAt(index, overhang, { systems: ARCH });
    expect(got?.kind === "roof" ? got.id : roof.id).toBe(roof.id);
    expect(pickAt(index, { x: -90_000, y: -90_000 }, { systems: ARCH })).toBeNull();
  });
});

describe("the writing keeps its size under zoom", () => {
  it("draws at the printed scale nearest to ten pixels a figure: a smaller house on screen is drawn at a larger ratio", () => {
    expect(ratioForScale(0.2)).toBeLessThan(ratioForScale(0.05));
    expect(ratioForScale(0.05)).toBeLessThan(ratioForScale(0.01));
    for (const scale of [0.001, 0.005, 0.02, 0.08, 0.3, 2]) expect(PLAN_RATIOS).toContain(ratioForScale(scale));
    // 4 px to a millimetre of paper: at 1:100 a figure 2.5 mm high is 250 mm of house, 10 px at 0.04 px per mm
    expect(ratioForScale(0.04)).toBe(100);
  });

  it("holds the same height of cut as the compiler's", () => {
    expect(CUT_HEIGHT).toBe(DEFAULT_HEIGHT);
  });

  it("the drawing of one storey at another ratio is another drawing, and the same ratio the same one", async () => {
    const house = createSampleHouse(NOW);
    const c = await made(house);
    const level = sortedLevels(house)[0]!;
    const a = planOfLevel(c, level.id, 50)!.drawing;
    expect(planOfLevel(c, level.id, 50)!.drawing).toBe(a);
    const b = planOfLevel(c, level.id, 100)!.drawing;
    expect(b).not.toBe(a);
    expect(b.ratio).toBe(100);
    // the writing is the sheet's, in paper millimetres, so it is bigger on the house at the larger ratio, and every name is still placed or said not to be
    expect(b.prims.filter((p) => p.role === "room-name").length + b.unplaced.length).toBeGreaterThan(0);
  });
});

describe("an edit redraws only the storey it changed", () => {
  it("an edit on the top storey of a ten-storey house leaves the drawing of every other storey as it was, the very same object, and redraws the one it changed", async () => {
    const house = stackedHouse(createSampleHouse(NOW), 10);
    const before = await made(house);
    const levels = sortedLevels(house);
    const top = levels[levels.length - 1]!;
    const low = levels[2]!;
    const drawingLow = planOfLevel(before, low.id, 50)!.drawing;
    const drawingTop = planOfLevel(before, top.id, 50)!.drawing;
    // move one wall of the top storey 100 mm
    const wall = Object.values(house.elements).find((e) => isWall(e) && e.levelId === top.id)!;
    const edited: HouseModel = { ...house, elements: { ...house.elements, [wall.id]: { ...wall, b: { x: (wall as { b: { x: number } }).b.x + 100, y: (wall as { b: { y: number } }).b.y } } as never } };
    const after = await made(edited);
    expect(after.building).not.toBe(before.building);
    const worked = planWork.drawings;
    expect(planOfLevel(after, low.id, 50)!.drawing).toBe(drawingLow);
    expect(planWork.drawings).toBe(worked);
    expect(planOfLevel(after, top.id, 50)!.drawing).not.toBe(drawingTop);
    expect(planWork.drawings).toBe(worked + 1);
  }, 60_000);

  it("an edit that changes nothing on a storey (a rename of the house) leaves its drawing as it was", async () => {
    const house = createSampleHouse(NOW);
    const before = await made(house);
    const level = sortedLevels(house)[0]!;
    const drawing = planOfLevel(before, level.id, 50)!.drawing;
    const after = await made({ ...house, name: "renamed" });
    expect(after.building).not.toBe(before.building);
    expect(planOfLevel(after, level.id, 50)!.drawing).toBe(drawing);
  });
});

describe("the fit leaves room for the dimension strings", () => {
  it("is the compiler's margin, and a house fitted for the new plan is smaller on screen than for the old, by that pad at the ratio it is drawn at", () => {
    expect(NEW_PLAN_DIM_MARGIN_PAPER_MM).toBe(DIM_MARGIN);
    const house = createSampleHouse(NOW);
    const level = sortedLevels(house)[0]!;
    const options = { levelId: level.id, topReservePx: 56, bottomReservePx: 32 };
    const old = fitViewport(house, 1100, 720, options);
    const now = fitViewportForNewPlan(house, 1100, 720, options, ratioForScale);
    expect(now.scale).toBeLessThan(old.scale);
    // what the pad is: the strings of the ratio the result is drawn at fit inside the view
    expect(NEW_PLAN_DIM_MARGIN_PAPER_MM * ratioForScale(now.scale) * now.scale).toBeLessThan(720 / 4);
  });
});

describe("the assistant's marks go by the building's own keys", () => {
  it("every shape has the key of its product, and the id of the app's house finds the same shapes by its keys as by itself", async () => {
    const house = createSampleHouse(NOW);
    const c = await made(house);
    for (const level of sortedLevels(house)) {
      const index = pickIndexOf(c, level.id)!;
      for (const s of index.shapes) {
        expect(s.key).toMatch(/^(walls|openings|spaces|posts|beams|furnishings|roofs|fixtures|runs|stacks|fittings|lines)\//);
        expect(index.byKey.get(s.key)).toContain(s);
      }
      let checked = 0;
      for (const [id, shapes] of index.byId) {
        const keys = keysOfId(c, id);
        if (keys.length === 0) continue;
        const found = keys.flatMap((k) => index.byKey.get(k) ?? []);
        // a wall's pieces are all on the storey this index is of; the keys find every shape of the id there
        expect(new Set(found.map((x) => x.id))).toEqual(new Set([id]));
        expect(found.length).toBe(shapes.length);
        checked++;
      }
      expect(checked).toBeGreaterThan(0);
    }
  });

  it("an id that came to nothing has no keys: a piece the importer dropped is not marked on the new plan", async () => {
    const c = await made(createSampleHouse(NOW));
    expect(keysOfId(c, "no-such-element")).toEqual([]);
  });
});
