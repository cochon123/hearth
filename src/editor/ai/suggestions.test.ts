import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples";
import { createEmptyHouse } from "@/core/samples/empty";
import { createNotASquareHouse } from "@/core/samples/not-a-square";
import type { HouseModel } from "@/core/model/types";
import {
  EMPTY_LOT_PROMPTS,
  FIX_BEFORE_BUILDING_PROMPT,
  composerSlashSuggestions,
  mentionSuggestions,
  startsWholeHouse,
  starterPrompts,
} from "./suggestions";

describe("mention suggestions", () => {
  it("includes selection, rooms, and levels", () => {
    const model = createSampleHouse();
    const rooms = Object.values(model.elements).filter((el) => el.kind === "room");
    const firstRoom = rooms[0]!;
    const items = mentionSuggestions({
      token: "@",
      model,
      selectionIds: [firstRoom.id],
    });
    expect(items.some((item) => item.kind === "selection" && item.ids.includes(firstRoom.id))).toBe(
      true,
    );
    expect(items.some((item) => item.kind === "room" && item.ids.includes(firstRoom.id))).toBe(true);
    expect(items.some((item) => item.kind === "level")).toBe(true);
  });

  it("finds an element beyond the initial twelve suggestions", () => {
    const model = createSampleHouse();
    const element = Object.values(model.elements).at(-1)!;
    const items = mentionSuggestions({ token: `@${element.id}`, model, selectionIds: [] });
    expect(items.some((item) => item.id === element.id)).toBe(true);
    expect(mentionSuggestions({ token: "@", model, selectionIds: [] }).length).toBeLessThanOrEqual(12);
  });

});

describe("composer slash suggestions", () => {
  it("offers issues, model, effort, and intents", () => {
    const items = composerSlashSuggestions("/");
    expect(items.some((item) => item.action === "issues")).toBe(true);
    expect(items.some((item) => item.action === "model")).toBe(true);
    expect(items.some((item) => item.action === "effort")).toBe(true);
    expect(items.some((item) => item.action === "insert")).toBe(true);
  });
});

describe("starter prompts", () => {
  it("offers whole-house briefs on an empty lot", () => {
    expect(starterPrompts(createEmptyHouse())).toEqual([...EMPTY_LOT_PROMPTS]);
  });

  it("does not offer a terrace to a house that already has one", () => {
    const prompts = starterPrompts(createNotASquareHouse());
    expect(prompts.some((prompt) => /terrace/i.test(prompt))).toBe(false);
  });

  it("offers a terrace once the open-air room is gone", () => {
    const house = createNotASquareHouse();
    const elements = Object.fromEntries(
      Object.entries(house.elements).filter(([, el]) => !el.tags?.includes("envelope:open-to-sky")),
    );
    const prompts = starterPrompts({ ...house, elements } as HouseModel);
    expect(prompts).toContain("Add a covered terrace off the living space");
  });

  it("always keeps the readiness question among four prompts", () => {
    for (const house of [createSampleHouse(), createNotASquareHouse()]) {
      const prompts = starterPrompts(house);
      expect(prompts).toHaveLength(4);
      expect(prompts).toContain(FIX_BEFORE_BUILDING_PROMPT);
      expect(new Set(prompts).size).toBe(4);
    }
  });
});

describe("whole-house intent", () => {
  it("treats every shipped empty-lot starter as a whole house, on any lot", () => {
    for (const prompt of EMPTY_LOT_PROMPTS) {
      expect(startsWholeHouse(createEmptyHouse(), prompt)).toBe(true);
      expect(startsWholeHouse(createNotASquareHouse(), prompt)).toBe(true);
    }
  });

  it("treats any first ask on an empty lot as a whole house, but not an edit", () => {
    expect(startsWholeHouse(createEmptyHouse(), "somewhere to read")).toBe(true);
    expect(startsWholeHouse(createEmptyHouse())).toBe(true);
    expect(startsWholeHouse(createNotASquareHouse(), "Add another bedroom")).toBe(false);
  });
});
