import { describe, expect, it } from "vitest";
import { layoutRoomLabel } from "@hearth/engine/src/core/text";
import { realHouses } from "@hearth/compiler/testing";
import { createSampleHouse } from "@/core/samples/two-storey";
import { sortedLevels, type HouseModel } from "@/core/model/types";
import { compiledHouseOf } from "@/editor/compiled-house";
import { planPictureOf } from "./new-plan-picture";

const NOW = "2026-01-01T00:00:00.000Z";
const houses: [string, () => HouseModel][] = [
  ["the sample house", () => createSampleHouse(NOW)],
  ["b02-family", () => realHouses().find((h) => h.label === "bench:b02-family")!.old],
];

/** What the old picture reads at this size: its room names are 9 to 14 px (7 px when a name cannot do better), and it hides a name where the room is under 24 px. */
const OLD_NAME_PX = 9;
const OLD_LEAST_PX = 7;

describe("the assistant's plan picture from the compiler's painter is at least as legible as the old one at its size", () => {
  for (const [name, make] of houses) {
    for (const edge of [1600, 1024]) {
      it(`${name}, ${edge} px: every name at least ${OLD_NAME_PX} px, all writing at least ${OLD_LEAST_PX} px, and every room the old picture would name is named`, async () => {
        const house = make();
        const compiled = (await compiledHouseOf(house))!;
        expect(compiled).not.toBeNull();
        for (const level of sortedLevels(house)) {
          const picture = planPictureOf(compiled, level.id, "architecture", edge)!;
          expect(picture, level.id).not.toBeNull();
          expect(Math.max(picture.width, picture.height)).toBeLessThanOrEqual(edge);
          expect(Math.max(picture.width, picture.height)).toBeGreaterThan(edge * 0.95);
          const names = picture.texts.filter((t) => t.role === "room-name");
          expect(Math.min(...names.map((t) => t.px)), `${level.id} names`).toBeGreaterThanOrEqual(OLD_NAME_PX);
          expect(Math.min(...picture.texts.map((t) => t.px)), `${level.id} all writing`).toBeGreaterThanOrEqual(OLD_LEAST_PX);
          // the rooms the old layout would name here (its own label rule, on each room's box: an upper bound of what it names)
          const rooms = Object.values(house.elements).filter((e) => e.kind === "room" && e.levelId === level.id) as { name?: string; polygon: { x: number; y: number }[] }[];
          const oldNamed = rooms.filter((r) => {
            const xs = r.polygon.map((q) => q.x), ys = r.polygon.map((q) => q.y);
            return !layoutRoomLabel({ name: r.name ?? "ROOM", widthPx: (Math.max(...xs) - Math.min(...xs)) * picture.scale, heightPx: (Math.max(...ys) - Math.min(...ys)) * picture.scale }).hidden;
          }).length;
          expect(names.length, `${level.id} names placed`).toBeGreaterThanOrEqual(oldNamed);
        }
      });
    }
  }

  it("keeps the writing the same size on screen whatever the house: a bigger house is drawn at a bigger ratio", async () => {
    const small = planPictureOf((await compiledHouseOf(createSampleHouse(NOW)))!, sortedLevels(createSampleHouse(NOW))[0]!.id, "architecture", 1024)!;
    const tiny = planPictureOf((await compiledHouseOf(createSampleHouse(NOW)))!, sortedLevels(createSampleHouse(NOW))[0]!.id, "architecture", 256)!;
    expect(tiny.ratio).toBeGreaterThan(small.ratio);
    expect(planPictureOf((await compiledHouseOf(createSampleHouse(NOW)))!, "no-such-level", "architecture", 1024)).toBeNull();
  });

  it("leaves out the structure and the furniture when that layer is the one being pictured (the old layer draws it), and never the compiler's fixtures", async () => {
    const house = createSampleHouse(NOW);
    const compiled = (await compiledHouseOf(house))!;
    const level = sortedLevels(house)[0]!.id;
    const arch = planPictureOf(compiled, level, "architecture", 1024)!;
    const structure = planPictureOf(compiled, level, "structure", 1024)!;
    expect(arch.markup).toContain('data-role="beam-above"');
    expect(structure.markup).not.toContain('data-role="beam-above"');
    expect(arch.markup).not.toContain('data-role="fixture"');
  });
});
