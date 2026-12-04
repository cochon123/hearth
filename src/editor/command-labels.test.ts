import "@/editor/studio-ready.fixtures";
import { describe, expect, it } from "vitest";
import { canUndo, undoLabel } from "@/core/commands/history";
import { loadLiveParts } from "./live-session";
import { plainCommandLabel } from "./command-labels";
import { useEditorStore } from "./store";

describe("what an edit is called where nothing named it", () => {
  it("has plain words for the commands the tools commit, and 'Change the house' for the rest", () => {
    expect(plainCommandLabel([{ type: "architecture.addDoor", payload: {} } as never])).toBe("Add a door");
    expect(plainCommandLabel([{ type: "elements.move", payload: {} } as never])).toBe("Move");
    expect(plainCommandLabel([{ type: "something.new", payload: {} } as never])).toBe("Change the house");
    expect(plainCommandLabel([])).toBe("Change the house");
  });

  it("the undo button of an edit a tool committed with no label says so in words (found by the real-app check: it said 'Undo architecture.addDoor')", async () => {
    await loadLiveParts();
    const s = () => useEditorStore.getState();
    s().newHouse();
    const level = s().model.levels[0]!.id;
    const corners = [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 4000 }, { x: 0, y: 4000 }];
    corners.forEach((p, i) => s().dispatch({ type: "architecture.addWall", payload: { id: `lw${i}`, levelId: level, a: p, b: corners[(i + 1) % 4]! } }));
    const wall = Object.values(s().model.elements).find((e) => e.kind === "wall")!;
    s().dispatch({ type: "architecture.addDoor", payload: { id: "label-door", levelId: level, wallId: wall.id, offsetMm: 2000, widthMm: 900 } });
    expect(canUndo(s().history)).toBe(true);
    expect(undoLabel(s().history)).toBe("Add a door");
    expect(undoLabel(s().history)).not.toMatch(/\./);
  });
});
