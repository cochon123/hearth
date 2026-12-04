import { describe, expect, it } from "vitest";
import { isDoor, isWall } from "@/core/model/guards";
import { createEmptyHouse } from "@/core/samples/empty";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import {
  effectiveHiddenIds,
  filteredViewModel,
  parseHiddenElementIds,
  pruneHiddenElementIds,
} from "./element-visibility";

const reduce = createReduce(architectureCommands);

function houseWithOpening() {
  const empty = createEmptyHouse();
  const levelId = empty.levels[0]!.id;
  let model = reduce(empty, {
    type: "architecture.addWall",
    payload: { id: "w", levelId, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 } },
  });
  model = reduce(model, {
    type: "architecture.addDoor",
    payload: { id: "d", levelId, wallId: "w", offsetMm: 800, widthMm: 900 },
  });
  return model;
}

describe("element visibility", () => {
  it("parses hidden ids and drops junk", () => {
    expect(parseHiddenElementIds(["a", "a", 1, "b", null])).toEqual(["a", "b"]);
    expect(parseHiddenElementIds("nope")).toEqual([]);
  });

  it("does not mutate the house document when hiding", () => {
    const model = houseWithOpening();
    const hidden = effectiveHiddenIds(model, ["d"]);
    const view = filteredViewModel(model, hidden);
    expect(model.elements.d).toBeDefined();
    expect(view.elements.d).toBeUndefined();
    expect(view.elements.w).toBeDefined();
    expect(Object.keys(model.elements).sort()).toEqual(["d", "w"]);
  });

  it("hides wall openings with a hidden host wall", () => {
    const model = houseWithOpening();
    const hidden = effectiveHiddenIds(model, ["w"]);
    expect(hidden.has("w")).toBe(true);
    expect(hidden.has("d")).toBe(true);
    const view = filteredViewModel(model, hidden);
    expect(view.elements.w).toBeUndefined();
    expect(view.elements.d).toBeUndefined();
  });

  it("keeps a hidden host in the lookup model when a visible element still references it", () => {
    const model = houseWithOpening();
    const door = model.elements.d;
    expect(door && isDoor(door)).toBe(true);
    const hidden = new Set(["w"]);
    const view = filteredViewModel(model, hidden);
    expect(view.elements.d).toBeDefined();
    expect(view.elements.w && isWall(view.elements.w)).toBe(true);
  });

  it("prunes ids that left the document", () => {
    const model = houseWithOpening();
    expect(pruneHiddenElementIds(["d", "ghost"], model)).toEqual(["d"]);
  });
});
