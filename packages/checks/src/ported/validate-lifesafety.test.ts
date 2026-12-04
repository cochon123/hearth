import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { validateArchitecture } from "./helpers";
import { createEmptyHouse } from "@/core/samples/empty";
import { buildSampleHouse } from "@/systems/sample";

const reduce = createReduce(architectureCommands);

/**
 * A bedroom (west) and a space beside it (east), walled all round: the check reads the building the walls make, so a room has to be a room the walls enclose.
 * The north wall is one run from corner to corner, and the partition meets it in a T.
 */
function base() {
  const empty = createEmptyHouse();
  const levelId = empty.levels[0]!.id;
  const wall = (id: string, a: [number, number], b: [number, number], wallRole: "external" | "internal") =>
    ({ type: "architecture.addWall", payload: { id, levelId, a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] }, thicknessMm: 200, wallRole } }) as const;
  let model = empty;
  for (const command of [
    wall("ext_n", [0, 0], [6000, 0], "external"),
    wall("ext_e", [6000, 0], [6000, 3700], "external"),
    wall("ext_s", [6000, 3700], [0, 3700], "external"),
    wall("ext_w", [0, 3700], [0, 0], "external"),
    wall("part", [4000, 0], [4000, 3700], "internal"),
  ]) model = reduce(model, command);
  const roomed = reduce(model, {
    type: "architecture.addRoom",
    payload: {
      id: "bed_1",
      levelId,
      name: "Bedroom",
      roomType: "bedroom",
      polygon: [
        { x: 100, y: 100 },
        { x: 3900, y: 100 },
        { x: 3900, y: 3600 },
        { x: 100, y: 3600 },
      ],
    },
  });
  return { model: roomed, levelId };
}

describe("life-safety plan check", () => {
  it("flags a bedroom with no rescue window", () => {
    const { model } = base();
    const issues = validateArchitecture(model);
    expect(issues.some((i) => i.id === "arch.life.egress.bed_1")).toBe(true);
  });

  it("is quiet when the bedroom has a compliant window", () => {
    const { model, levelId } = base();
    const next = reduce(model, {
      type: "architecture.addWindow",
      payload: {
        id: "win_egress",
        levelId,
        wallId: "ext_n",
        offsetMm: 1000,
        widthMm: 1200,
        heightMm: 1200,
        sillHeightMm: 900,
      },
    });
    const issues = validateArchitecture(next);
    expect(issues.some((i) => i.id === "arch.life.egress.bed_1")).toBe(false);
  });

  it("flags a high-sill window as non-egress", () => {
    const { model, levelId } = base();
    const next = reduce(model, {
      type: "architecture.addWindow",
      payload: {
        id: "win_high",
        levelId,
        wallId: "ext_n",
        offsetMm: 1000,
        widthMm: 1800,
        heightMm: 600,
        sillHeightMm: 1500,
      },
    });
    const issues = validateArchitecture(next);
    expect(issues.some((i) => i.id === "arch.life.egress.bed_1")).toBe(true);
  });

  describe("ceiling heights (NBC 9.5.3.1)", () => {
    const FT = 304.8;
    const withLevel = (model: ReturnType<typeof base>["model"], levelId: string, heightMm: number) => ({
      ...model,
      levels: model.levels.map((l) => (l.id === levelId ? { ...l, heightMm } : l)),
    });
    const living = (model: ReturnType<typeof base>["model"], levelId: string) =>
      reduce(model, {
        type: "architecture.addRoom",
        payload: {
          id: "liv_1",
          levelId,
          name: "Living",
          roomType: "living",
          polygon: [
            { x: 4100, y: 100 },
            { x: 5900, y: 100 },
            { x: 5900, y: 3600 },
            { x: 4100, y: 3600 },
          ],
        },
      });
    const ceiling = (model: ReturnType<typeof base>["model"], levelId: string) =>
      validateArchitecture(model).find((i) => i.id === `arch.life.ceiling.low.${levelId}`);

    it("does not flag a standard 8 ft modular storey", () => {
      const { model, levelId } = base();
      expect(ceiling(withLevel(living(model, levelId), levelId, 8 * FT), levelId)).toBeUndefined();
    });

    it("warns when a living room has about 7 ft of clear height", () => {
      const { model, levelId } = base();
      const issue = ceiling(withLevel(living(model, levelId), levelId, 7 * FT), levelId);
      expect(issue?.severity).toBe("warning");
      expect(issue?.elementIds).toEqual(["liv_1"]);
      expect(issue?.message).toContain("2.30 m");
    });

    it("lets a bedroom-only storey keep 2.1 m, the code's alternative for bedrooms", () => {
      const { model, levelId } = base();
      expect(ceiling(withLevel(model, levelId, 2200), levelId)).toBeUndefined();
    });

    it("is an error below the 2.1 m every finished room needs", () => {
      const { model, levelId } = base();
      expect(ceiling(withLevel(model, levelId, 2000), levelId)?.severity).toBe("error");
    });

    it("measures under the floor above, not floor to floor", () => {
      const { model, levelId } = base();
      const upper = { id: "lvl_up", name: "Upper", elevationMm: 8 * FT, heightMm: 8 * FT, order: 1 };
      const stacked = { ...withLevel(living(model, levelId), levelId, 8 * FT), levels: [...model.levels.map((l) => ({ ...l, heightMm: 8 * FT })), upper] };
      // 8 ft floor to floor leaves about 2.18 m under the upper floor's build-up.
      expect(ceiling(stacked, levelId)?.severity).toBe("warning");
      const nineFootTwo = { ...stacked, levels: [{ ...stacked.levels[0]!, heightMm: 2750 }, { ...upper, elevationMm: 2750 }] };
      expect(ceiling(nineFootTwo, levelId)).toBeUndefined();
    });

    it("writes the heights in the house's units", () => {
      const { model, levelId } = base();
      const imperial = { ...withLevel(living(model, levelId), levelId, 7 * FT), settings: { units: "imperial" as const } };
      const issue = ceiling(imperial, levelId);
      expect(issue?.message).toContain(`7'-7"`);
      expect(issue?.message).not.toMatch(/\d m\b|mm/);
    });
  });

  it("the shipped sample house has no life-safety errors", () => {
    const sample = buildSampleHouse();
    const issues = validateArchitecture(sample).filter((i) => i.severity === "error");
    expect(issues.map((i) => i.id)).toEqual([]);
  });

  it("ignores sliding closet doors for bedroom width", () => {
    const { model, levelId } = base();
    const next = reduce(model, {
      type: "architecture.addDoor",
      payload: {
        id: "closet_slider",
        levelId,
        wallId: "ext_n",
        offsetMm: 500,
        widthMm: 600,
        doorType: "sliding",
      },
    });
    const issues = validateArchitecture(next);
    expect(issues.some((i) => i.id === "arch.life.door.narrow.closet_slider")).toBe(false);
  });

  it("flags a missing entry when the house has rooms but no doors", () => {
    const { model } = base();
    const issues = validateArchitecture(model);
    expect(issues.some((i) => i.id === "arch.life.entry.missing")).toBe(true);
    expect(issues.find((i) => i.id === "arch.life.entry.missing")?.severity).toBe("error");
  });

  it("blocks bedrooms and bathrooms without a door path from the entry", () => {
    const { model, levelId } = base();
    const withBath = reduce(model, {
      type: "architecture.addRoom",
      payload: {
        id: "bath_1",
        levelId,
        name: "Bathroom",
        roomType: "bathroom",
        polygon: [
          { x: 4100, y: 100 },
          { x: 5900, y: 100 },
          { x: 5900, y: 3600 },
          { x: 4100, y: 3600 },
        ],
      },
    });
    const issues = validateArchitecture(withBath);
    expect(issues.some((i) => i.id === "arch.circulation.unreachable.bed_1")).toBe(true);
    expect(issues.some((i) => i.id === "arch.circulation.unreachable.bath_1")).toBe(true);
  });

  it("counts an exterior bedroom door as a rescue opening", () => {
    const { model, levelId } = base();
    const next = reduce(model, {
      type: "architecture.addDoor",
      payload: {
        id: "garden_door",
        levelId,
        wallId: "ext_n",
        offsetMm: 500,
        widthMm: 900,
        doorType: "single",
      },
    });
    const issues = validateArchitecture(next);
    expect(issues.some((i) => i.id === "arch.life.egress.bed_1")).toBe(false);
  });

  it("does not let a far window on the same wall satisfy egress", () => {
    const { model, levelId } = base();
    const next = reduce(model, {
      type: "architecture.addWindow",
      payload: {
        id: "win_far",
        levelId,
        wallId: "ext_n",
        offsetMm: 4500,
        widthMm: 1200,
        heightMm: 1200,
        sillHeightMm: 900,
      },
    });
    const issues = validateArchitecture(next);
    expect(issues.some((i) => i.id === "arch.life.egress.bed_1")).toBe(true);
  });
});
