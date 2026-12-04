import { describe, expect, it } from "vitest";
import { incomingCommandError } from "./incoming";
import { createEmptyHouse } from "@/core/samples/empty";
import { forbiddenCopy } from "@/agent/tools/mutate";
import { safeParseHouseModel } from "@/core/model/schema";
import type { HouseElement } from "@/core/model/elements";

describe("incomingCommandError", () => {
  it("explains an incomplete wall without coding words", () => {
    const model = createEmptyHouse();
    const reason = incomingCommandError(model, {
      type: "elements.batch",
      payload: {
        add: [
          {
            id: "wall_bad",
            kind: "wall",
            levelId: model.levels[0]!.id,
            a: { x: 0, y: 0 },
            b: { x: 4000, y: 0 },
            thicknessMm: 100,
            wallRole: "internal",
          } as HouseElement,
        ],
      },
    });
    expect(reason).toBe("That wall is not complete enough to put on the plan: systemId, heightMm, isLoadBearing are missing.");
    expect(forbiddenCopy(reason!)).toBe(false);
  });

  it("refuses a room that names a storey the house does not have", () => {
    const model = createEmptyHouse();
    const reason = incomingCommandError(model, {
      type: "architecture.addRoom",
      payload: {
        id: "gf_room_bedroom_2",
        levelId: "lvl_ground",
        name: "Bedroom 2",
        roomType: "bedroom",
        polygon: [
          { x: 20000, y: 200 },
          { x: 24000, y: 200 },
          { x: 24000, y: 4200 },
          { x: 20000, y: 4200 },
        ],
      },
    });
    expect(reason).toBe('Element "gf_room_bedroom_2" references unknown level "lvl_ground"');
    expect(forbiddenCopy(reason!)).toBe(false);
  });

  it("allows that room when the same step has already added the storey", () => {
    const model = createEmptyHouse();
    const levelIds = new Set(model.levels.map((level) => level.id));
    levelIds.add("lvl_ground");
    expect(
      incomingCommandError(
        model,
        {
          type: "architecture.addRoom",
          payload: {
            id: "gf_room_bedroom_2",
            levelId: "lvl_ground",
            name: "Bedroom 2",
            roomType: "bedroom",
            polygon: [
              { x: 20000, y: 200 },
              { x: 24000, y: 200 },
              { x: 24000, y: 4200 },
              { x: 20000, y: 4200 },
            ],
          },
        },
        levelIds,
      ),
    ).toBeNull();
  });

  it("allows a complete wall", () => {
    const model = createEmptyHouse();
    expect(
      incomingCommandError(model, {
        type: "elements.batch",
        payload: {
          add: [
            {
              id: "wall_ok",
              kind: "wall",
              systemId: "architecture",
              levelId: model.levels[0]!.id,
              a: { x: 0, y: 0 },
              b: { x: 4000, y: 0 },
              thicknessMm: 100,
              heightMm: 2700,
              isLoadBearing: false,
              wallRole: "internal",
            },
          ],
        },
      }),
    ).toBeNull();
  });

  it("keeps a house with an incomplete wall from parsing", () => {
    const house = createEmptyHouse();
    const parsed = safeParseHouseModel({
      ...house,
      elements: {
        wall_bad: {
          id: "wall_bad",
          kind: "wall",
          levelId: house.levels[0]!.id,
          a: { x: 0, y: 0 },
          b: { x: 4000, y: 0 },
          thicknessMm: 100,
          wallRole: "internal",
        },
      },
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.message).toBe("That wall is not complete enough to put on the plan: systemId, heightMm, isLoadBearing are missing.");
  });
});
