import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { createEmptyHouse } from "@/core/samples/empty";
import { isDoor, isWall } from "@/core/model/guards";
import {
  canDuplicateElement,
  contextMenuCapabilities,
  contextMenuIdsForHit,
  deleteCommands,
  duplicateCommands,
  DUPLICATE_OFFSET_MM,
} from "./actions";
import type { HouseElement } from "@/core/model/elements";

const reduce = createReduce(architectureCommands);

function house() {
  const empty = createEmptyHouse();
  const levelId = empty.levels[0]!.id;
  let model = reduce(empty, {
    type: "architecture.addWall",
    payload: { id: "w", levelId, a: { x: 0, y: 0 }, b: { x: 5000, y: 0 }, name: "North" },
  });
  model = reduce(model, {
    type: "architecture.addDoor",
    payload: { id: "d", levelId, wallId: "w", offsetMm: 800, widthMm: 900, name: "Entry" },
  });
  return model;
}

describe("element context actions", () => {
  it("duplicates a wall and its hosted opening with a new id", () => {
    const model = house();
    const commands = duplicateCommands(model, "w");
    expect(commands.length).toBe(2);
    expect(commands.every((c) => c.type === "element.add")).toBe(true);
    const wall = commands[0]!.type === "element.add" ? commands[0].payload.element : undefined;
    expect(wall && isWall(wall) && wall.id !== "w").toBe(true);
    expect(wall && isWall(wall) && wall.a.x).toBe(DUPLICATE_OFFSET_MM);
    expect(wall && isWall(wall) && wall.name).toBe("North copy");
    const door = commands[1]!.type === "element.add" ? commands[1].payload.element : undefined;
    expect(door && isDoor(door) && door.wallId === wall?.id).toBe(true);
  });

  it("duplicates a door along the host wall instead of detaching it", () => {
    const model = house();
    const commands = duplicateCommands(model, "d");
    expect(commands).toHaveLength(1);
    const copy = commands[0]!.type === "element.add" ? commands[0].payload.element : undefined;
    expect(copy && isDoor(copy) && copy.wallId).toBe("w");
    expect(copy && isDoor(copy) && copy.offsetMm).toBeGreaterThan(800);
  });

  it("does not duplicate circuits", () => {
    const circuit = {
      id: "c1",
      kind: "electrical.circuit",
      systemId: "electrical",
      levelId: "lvl",
    } as HouseElement;
    expect(canDuplicateElement(circuit)).toBe(false);
  });

  it("offers inspect, ask, hide, duplicate, and delete for a wall", () => {
    const model = house();
    const caps = contextMenuCapabilities(model, ["w"]);
    expect(caps).toEqual({
      inspect: true,
      askAi: true,
      hide: true,
      duplicate: true,
      remove: true,
    });
    expect(deleteCommands(["w"])).toEqual([{ type: "element.remove", payload: { id: "w" } }]);
  });

  it("targets the hit alone unless it is part of a multi-selection", () => {
    expect(contextMenuIdsForHit([], "w")).toEqual(["w"]);
    expect(contextMenuIdsForHit(["w"], "w")).toEqual(["w"]);
    expect(contextMenuIdsForHit(["w", "d"], "w")).toEqual(["w", "d"]);
    expect(contextMenuIdsForHit(["w", "d"], "other")).toEqual(["other"]);
  });
});
