import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { createEmptyHouse } from "@/core/samples/empty";
import { isDoor, isWall } from "@/core/model/guards";
import { moveCommandsForSelection, previewMovedModel } from "./preview-model";

const reduce = createReduce(architectureCommands);

describe("previewMovedModel", () => {
  it("matches the reducer when translating a wall and its hosted door", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = reduce(empty, {
      type: "architecture.addWall",
      payload: { id: "w", levelId, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 } },
    });
    model = reduce(model, {
      type: "architecture.addDoor",
      payload: { id: "d", levelId, wallId: "w", offsetMm: 800 },
    });

    const preview = previewMovedModel(model, ["w", "d"], 200, 0);
    const committed = reduce(model, { type: "element.move", payload: { id: "w", dx: 200, dy: 0 } });

    const wall = preview.elements.w;
    const door = preview.elements.d;
    expect(wall && isWall(wall) && wall.a.x).toBe(200);
    expect(door && isDoor(door) && door.offsetMm).toBe(800);
    expect(preview.elements.w).toEqual(committed.elements.w);
    expect(preview.elements.d).toEqual(committed.elements.d);
  });

  it("moves a wall and its selected door once", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = reduce(empty, {
      type: "architecture.addWall",
      payload: { id: "w", levelId, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 } },
    });
    model = reduce(model, {
      type: "architecture.addDoor",
      payload: { id: "d", levelId, wallId: "w", offsetMm: 800 },
    });
    const cmds = moveCommandsForSelection(model, ["w", "d"], 100, 0);
    expect(cmds).toEqual([{ type: "elements.move", payload: { ids: ["w", "d"], dx: 100, dy: 0 } }]);
    // The reducer moves the door once, with its wall.
    const moved = previewMovedModel(model, ["w", "d"], 100, 0);
    expect(moved.elements.d).toEqual(model.elements.d);
  });
});
