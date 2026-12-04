import "@/editor/studio-ready.fixtures";
import { describe, expect, it } from "vitest";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { toolResultTextForModel } from "@/agent/tools/capture";
import type { RoomElement } from "@/core/model/elements";
import { createSampleHouse } from "@/core/samples/two-storey";
import { toToolRow } from "@/editor/chat/timeline/tool-label";
import { stepSentence } from "@/agent/tools/step-names";

function aRoom(executor: HeadlessExecutor): RoomElement {
  const room = Object.values(executor.model.elements).find((el): el is RoomElement => el.kind === "room" && Boolean(el.name));
  if (!room) throw new Error("sample house has no named room");
  return room;
}

function middleOf(room: RoomElement) {
  const xs = room.polygon.map((p) => p.x);
  const ys = room.polygon.map((p) => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

describe("steps say what they did", () => {
  it("names a placed fixture and its room on the timeline, and leaves the design partner's words alone", async () => {
    const executor = new HeadlessExecutor({ model: createSampleHouse() });
    const room = aRoom(executor);
    const args = { levelId: room.levelId, fixtureType: "toilet", position: middleOf(room) };
    const result = await executor.run("plumbing_add_fixture", args);
    expect(result.ok).toBe(true);
    expect(result.changes?.added).toEqual([`Toilet · ${room.name}`]);
    expect(toToolRow({ id: "it_1", callId: "c_1", tool: "plumbing_add_fixture", args, status: "done", result }).label).toBe(`Added Toilet · ${room.name}`);
    // The names are for the timeline; the design partner reads what it read before.
    expect(result.text).toBe("Add fixture");
    const forModel = toolResultTextForModel(result);
    expect(forModel).not.toContain('"changes"');
    expect(forModel).not.toContain("Toilet");
    expect(forModel).toBe(toolResultTextForModel({ ...result, changes: undefined }));
  });

  it("names one moved item, and what a removal took with it", async () => {
    const executor = new HeadlessExecutor({ model: createSampleHouse() });
    const room = aRoom(executor);
    const moved = await executor.run("house_move_elements", { ids: [room.id], dxMm: 300, dyMm: 400 });
    expect(moved.changes?.sentence).toMatch(new RegExp(`^Moved ${room.name} · `));
    expect(moved.text).toMatch(/^Moved 1 items · /);
    const removed = await executor.run("house_remove_elements", { ids: [room.id] });
    expect(removed.changes?.sentence).toBe(`Removed ${room.name}`);
    expect(removed.text).toBe("Removed 1 item");
    expect(removed.changes?.removed?.[0]).toBe(room.name);
  });

  it("counts repeats, and keeps a title that already says more than the names", () => {
    expect(stepSentence("Add device", { added: ["Duplex receptacle ×4 · Kitchen", "Switch · Kitchen"] })).toBe(
      "Added Duplex receptacle ×4 · Kitchen and 1 more",
    );
    expect(stepSentence("Connect all to nearest stack", { added: ["Drain pipe ×9"] })).toBeNull();
    expect(stepSentence("Add fixture", { changed: ["Toilet"] })).toBeNull();
  });
});
