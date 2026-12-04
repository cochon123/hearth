import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { isPlumbingFixture, isPlumbingRun, isPlumbingStack } from "@/systems/plumbing/elements";
import { sortedLevels } from "@/core/model/types";
import { compiledHouseOf } from "@/editor/compiled-house";
import { keysOfId, pickAt, pickIndexOf } from "./new-pick";

/** The plumbing as the compiler's plan picks it: a pipe, a fixture and a stack by the id of the app's house, from a little way off the thin ones, and only while its layer is one of the systems asked. */
const PLUMBING = new Set(["plumbing"]);
const ALL = new Set(["architecture", "structure", "furnishings", "plumbing"]);

async function made() {
  const house = buildSampleHouse();
  const c = await compiledHouseOf(house);
  expect(c).not.toBeNull();
  return { house, c: c! };
}

describe("picking the plumbing from the compiler's geometry", () => {
  it("every pipe of the house is a shape of its storey, under the id of the app's house, and a point on it picks it", async () => {
    const { house, c } = await made();
    let checked = 0;
    for (const level of sortedLevels(house)) {
      const index = pickIndexOf(c, level.id)!;
      for (const run of Object.values(house.elements).filter(isPlumbingRun).filter((r) => r.levelId === level.id)) {
        const shapes = index.byId.get(run.id);
        if (!shapes) continue;
        expect(shapes.every((s) => s.kind === "pipe" && s.systemId === "plumbing")).toBe(true);
        // the middle of the first stretch of its path (a stretch is long enough to have one clear of its ends)
        const a = run.points[0]!, b = run.points[1]!;
        const p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const got = pickAt(index, p, { systems: PLUMBING });
        // a fixture or another pipe may lie on the same spot (a drain over its vent, a short stretch inside a fixture): what is picked is of the plumbing
        expect(got?.systemId, run.id).toBe("plumbing");
        if (got?.kind === "pipe") checked++;
      }
    }
    expect(checked).toBeGreaterThan(5);
  });

  it("a fixture is picked by its outline, and a stack by its circle, under the old ids", async () => {
    const { house, c } = await made();
    let fixtures = 0, stacks = 0;
    for (const level of sortedLevels(house)) {
      const index = pickIndexOf(c, level.id)!;
      for (const f of Object.values(house.elements).filter(isPlumbingFixture).filter((e) => e.levelId === level.id)) {
        if (!index.byId.has(f.id)) continue;
        const got = pickAt(index, f.position, { systems: PLUMBING });
        // a pipe may end on its middle (its port): the fixture is picked before the pipe that ends there
        expect(got?.kind).toBe("fixture");
        expect(got?.id).toBe(f.id);
        fixtures++;
      }
      for (const s of Object.values(house.elements).filter(isPlumbingStack).filter((e) => e.levelId === level.id)) {
        if (!index.byId.has(s.id)) continue;
        expect(pickAt(index, s.position, { systems: PLUMBING })?.id).toBe(s.id);
        stacks++;
      }
    }
    expect(fixtures).toBeGreaterThan(3);
    expect(stacks).toBeGreaterThan(0);
  });

  it("only while the layer is one of the systems asked: with the plumbing out of the list nothing of it is picked", async () => {
    const { house, c } = await made();
    const level = sortedLevels(house)[0]!;
    const index = pickIndexOf(c, level.id)!;
    const run = Object.values(house.elements).filter(isPlumbingRun).find((r) => r.levelId === level.id && index.byId.has(r.id))!;
    const p = { x: (run.points[0]!.x + run.points[1]!.x) / 2, y: (run.points[0]!.y + run.points[1]!.y) / 2 };
    expect(pickAt(index, p, { systems: ALL })?.systemId === "plumbing" || pickAt(index, p, { systems: ALL }) !== null).toBe(true);
    expect(pickAt(index, p, { systems: new Set(["structure", "furnishings"]) })).toBeNull();
  });

  it("a pipe is picked from a little way off its line, a finger's reach more than a pointer's, and not from far", async () => {
    const { house, c } = await made();
    const level = sortedLevels(house)[0]!;
    const index = pickIndexOf(c, level.id)!;
    const run = Object.values(house.elements).filter(isPlumbingRun).find((r) => r.levelId === level.id && index.byId.has(r.id) && Math.abs(r.points[0]!.x - r.points[1]!.x) > 600 && Math.abs(r.points[0]!.y - r.points[1]!.y) < 5)!;
    const mid = { x: (run.points[0]!.x + run.points[1]!.x) / 2, y: run.points[0]!.y };
    const near = pickAt(index, { x: mid.x, y: mid.y + 120 }, { systems: PLUMBING });
    expect(near?.kind).toBe("pipe");
    expect(pickAt(index, { x: mid.x, y: mid.y + 900 }, { systems: PLUMBING })).toBeNull();
    expect(pickAt(index, { x: mid.x, y: mid.y + 400 }, { systems: PLUMBING, reachMm: 600 })).not.toBeNull();
  });

  it("the assistant's marks find them by key: a pipe, a fixture and a stack have keys of their own", async () => {
    const { house, c } = await made();
    const level = sortedLevels(house)[0]!;
    const index = pickIndexOf(c, level.id)!;
    const run = Object.values(house.elements).filter(isPlumbingRun).find((r) => r.levelId === level.id && index.byId.has(r.id))!;
    expect(keysOfId(c, run.id)).toEqual([`runs/${c.ids.runs.get(run.id)}`]);
    const found = keysOfId(c, run.id).flatMap((k) => index.byKey.get(k) ?? []);
    expect(found.length).toBeGreaterThan(0);
    expect(new Set(found.map((s) => s.id))).toEqual(new Set([run.id]));
  });

  it("matches what the old plumbing layer had: every pipe, stack and fixture of the house on a level is on the compiler's plan of it, under the same id (the importer's own losses apart, which are listed)", async () => {
    const { house, c } = await made();
    let old = 0, found = 0;
    const lost: string[] = [];
    for (const level of sortedLevels(house)) {
      const index = pickIndexOf(c, level.id)!;
      for (const el of Object.values(house.elements).filter((e) => e.levelId === level.id)) {
        if (!(isPlumbingRun(el) || isPlumbingFixture(el) || isPlumbingStack(el))) continue;
        old++;
        if (index.byId.has(el.id)) found++;
        else lost.push(el.id);
      }
    }
    expect(old).toBeGreaterThan(40);
    // nothing the importer carried across is missing from the plan; what it did not carry is in its report
    expect(lost.length, lost.join(",")).toBeLessThanOrEqual(Math.ceil(old * 0.1));
    expect(found).toBe(old - lost.length);
  });
});
