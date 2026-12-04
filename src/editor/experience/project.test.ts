import { describe, expect, it } from "vitest";
import { isWall } from "@/core/model/guards";
import { buildNamedHouse, experienceFromPrepared } from "./project";

describe("project factory", () => {
  it("names a scratch house without walls", () => {
    const house = buildNamedHouse("scratch", "  Ridge cabin ");
    expect(house.name).toBe("Ridge cabin");
    expect(Object.values(house.elements).some(isWall)).toBe(false);
  });

  it("names the sample house and keeps geometry", () => {
    const house = buildNamedHouse("sample", "Sample lodge");
    expect(house.name).toBe("Sample lodge");
    expect(Object.values(house.elements).some(isWall)).toBe(true);
  });

  it("mints a fresh id per house so sample houses never share storage", () => {
    const first = buildNamedHouse("sample", "Hailey");
    const second = buildNamedHouse("sample", "Willow");
    expect(first.id).not.toBe("house_sample_hearth");
    expect(second.id).not.toBe("house_sample_hearth");
    expect(first.id).not.toBe(second.id);
  });

  it("stamps a house id onto a prepared project", () => {
    const model = buildNamedHouse("scratch", "Cabin");
    expect(
      experienceFromPrepared({
        name: "Cabin",
        path: "/tmp/cabin",
        kind: "scratch",
        model,
        persistence: "desktop",
      }),
    ).toEqual({
      name: "Cabin",
      path: "/tmp/cabin",
      kind: "scratch",
      houseId: model.id,
    });
  });
});
