import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { describePlan } from "./plan-summary";

describe("describePlan", () => {
  const house = buildSampleHouse();
  const ground = house.levels.find((l) => /ground/i.test(l.name)) ?? house.levels[0];

  it("names the floor, counts its rooms and gives each one's size", () => {
    const text = describePlan(house, ground.id);
    expect(text).toContain(ground.name);
    expect(text).toMatch(/\. \d+ rooms?: /);
    expect(text).toMatch(/Living, \d+(\.\d)? square metres/);
  });

  it("only lists rooms on the chosen floor", () => {
    const other = house.levels.find((l) => l.id !== ground.id);
    if (!other) throw new Error("sample house needs two floors");
    expect(describePlan(house, other.id)).not.toBe(describePlan(house, ground.id));
  });

  it("says so when a floor is empty, without keyboard instructions", () => {
    const text = describePlan({ levels: house.levels, elements: {} }, ground.id);
    expect(text).toMatch(/No rooms/);
    expect(text).not.toMatch(/Arrow|Plus|minus/i);
  });
});
