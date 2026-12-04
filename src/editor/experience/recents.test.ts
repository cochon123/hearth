import { describe, expect, it } from "vitest";
import {
  experienceProjectId,
  parseRecentHouses,
  sameExperienceProject,
  upsertRecentHouse,
} from "./recents";

describe("recent houses", () => {
  it("identifies a house by its id, not its folder", () => {
    expect(experienceProjectId({ name: "Cabin", path: "/tmp/cabin", houseId: "h1" })).toBe(
      "h1",
    );
    expect(experienceProjectId({ name: "Cabin", path: null, houseId: "h1" })).toBe("h1");
  });

  it("moves the latest house to the front without duplicating it", () => {
    const cabin = { name: "Cabin", path: "/tmp/cabin", kind: "opened" as const };
    const shop = { name: "Shop", path: "/tmp/shop", kind: "scratch" as const };
    const next = upsertRecentHouse(upsertRecentHouse([cabin], shop), cabin);
    expect(next.map((row) => row.name)).toEqual(["Cabin", "Shop"]);
  });

  it("treats different house ids as different houses even in one folder", () => {
    expect(
      sameExperienceProject(
        { name: "A", path: "/tmp/a", houseId: "1" },
        { name: "B", path: "/tmp/a", houseId: "2" },
      ),
    ).toBe(false);
    expect(
      sameExperienceProject(
        { name: "A", path: "/tmp/a", houseId: "1" },
        { name: "B", path: "/tmp/other", houseId: "1" },
      ),
    ).toBe(true);
  });

  it("reads a stored recents list", () => {
    expect(
      parseRecentHouses([
        { name: "Cabin", path: "/tmp/cabin", kind: "opened", houseId: "h1" },
        { name: "  ", path: "/tmp/bad" },
        { name: "Shop", path: null, kind: "scratch" },
      ]),
    ).toEqual([
      { name: "Cabin", path: "/tmp/cabin", kind: "opened", houseId: "h1" },
      { name: "Shop", path: null, kind: "scratch" },
    ]);
  });
});
