import { describe, expect, it } from "vitest";
import {
  applyCommand,
  applyCommands,
  canRedo,
  canUndo,
  createHistory,
  redo,
  undo,
  undoLabel,
  trimPast,
  HISTORY_ELEMENT_BUDGET,
} from "@/core/commands/history";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { createEmptyHouse } from "@/core/samples/empty";

const reduce = createReduce(architectureCommands);

describe("command history", () => {
  it("applies, undoes, and redoes a wall", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let history = createHistory(empty);

    history = applyCommand(
      history,
      {
        type: "architecture.addWall",
        payload: {
          id: "wall_a",
          levelId,
          a: { x: 0, y: 0 },
          b: { x: 4000, y: 0 },
        },
      },
      reduce,
    );

    expect(history.present.elements["wall_a"]?.kind).toBe("wall");
    expect(canUndo(history)).toBe(true);
    expect(canRedo(history)).toBe(false);

    history = undo(history);
    expect(history.present.elements["wall_a"]).toBeUndefined();
    expect(canRedo(history)).toBe(true);

    history = redo(history);
    expect(history.present.elements["wall_a"]?.kind).toBe("wall");
  });

  it("clears the redo stack after a new command", () => {
    const empty = createEmptyHouse();
    let history = createHistory(empty);
    history = applyCommand(
      history,
      {
        type: "house.setName",
        payload: { name: "One" },
      },
      reduce,
    );
    expect(history.pastLabels).toEqual(["house.setName"]);
    history = undo(history);
    expect(history.futureLabels[0]).toBe("house.setName");
    history = applyCommand(
      history,
      {
        type: "house.setName",
        payload: { name: "Two" },
      },
      reduce,
    );
    expect(canRedo(history)).toBe(false);
    expect(history.present.name).toBe("Two");
  });

  it("no-ops when the model reference is unchanged", () => {
    const empty = createEmptyHouse();
    const history = createHistory(empty);
    const next = applyCommand(
      history,
      { type: "element.remove", payload: { id: "missing" } },
      reduce,
    );
    expect(next).toBe(history);
  });

  it("cascades delete from a wall to hosted doors", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let history = createHistory(empty);
    history = applyCommand(
      history,
      {
        type: "architecture.addWall",
        payload: {
          id: "wall_host",
          levelId,
          a: { x: 0, y: 0 },
          b: { x: 4000, y: 0 },
        },
      },
      reduce,
    );
    history = applyCommand(
      history,
      {
        type: "architecture.addDoor",
        payload: {
          id: "door_1",
          levelId,
          wallId: "wall_host",
          offsetMm: 800,
        },
      },
      reduce,
    );
    history = applyCommand(
      history,
      { type: "element.remove", payload: { id: "wall_host" } },
      reduce,
    );
    expect(history.present.elements["door_1"]).toBeUndefined();
  });

  it("applies several commands as one undo step", () => {
    const empty = createEmptyHouse();
    let history = createHistory(empty);
    history = applyCommands(
      history,
      [
        { type: "house.setName", payload: { name: "Alpha" } },
        { type: "house.setDescription", payload: { description: "Batch" } },
      ],
      reduce,
      "Rename house",
    );
    expect(history.present.name).toBe("Alpha");
    expect(history.present.description).toBe("Batch");
    expect(history.past).toHaveLength(1);
    expect(undoLabel(history)).toBe("Rename house");
    history = undo(history);
    expect(history.present.name).toBe(empty.name);
    expect(history.present.description).toBeUndefined();
  });

  it("drops oldest snapshots when past houses get large", () => {
    const empty = createEmptyHouse();
    const bulky = {
      ...empty,
      elements: Object.fromEntries(
        Array.from({ length: 4_000 }, (_, i) => [
          `el_${i}`,
          { id: `el_${i}`, kind: "note", name: "n", levelId: empty.levels[0]!.id },
        ]),
      ),
    } as unknown as typeof empty;
    const past = Array.from({ length: 10 }, () => bulky);
    const pastLabels = Array.from({ length: 10 }, (_, i) => `step ${i}`);
    const trimmed = trimPast(past, pastLabels, bulky);
    expect(trimmed.past.length * 4_000).toBeLessThanOrEqual(HISTORY_ELEMENT_BUDGET);
    expect(trimmed.past.length).toBeGreaterThanOrEqual(4);
    expect(trimmed.pastLabels).toHaveLength(trimmed.past.length);
  });
});
