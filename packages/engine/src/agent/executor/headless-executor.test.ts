// This test checks a whole house: the architecture check reads the compiler's building, which the checks package gives the engine.
import "@hearth/checks";
import { describe, expect, it } from "vitest";
import { HeadlessExecutor } from "./headless-executor";
import { mergeCommandHandlers } from "@/core/registry";
import { isRoom } from "@/core/model/guards";
import { ANALYSIS_SYSTEMS, ENGINE_SYSTEMS } from "@/systems/analysis-registry";
import { buildSampleHouse } from "@/systems/sample";

describe("headless executor", () => {
  it("adds a room and records one history entry per turn", async () => {
    const house = buildSampleHouse();
    const beforeRooms = Object.values(house.elements).filter(isRoom).length;
    const executor = new HeadlessExecutor({ model: structuredClone(house) });
    executor.beginTurn("Add a bedroom");
    const kitchen = Object.values(executor.model.elements).find(
      (el) => isRoom(el) && /kitchen/i.test(el.name ?? ""),
    );
    await executor.run("editor_select", { ids: [kitchen!.id] });
    const added = await executor.run("architecture_add_room", {
      levelId: executor.levelId,
      name: "Bedroom 2",
      roomType: "bedroom",
      polygon: [
        { x: 20000, y: 200 },
        { x: 24000, y: 200 },
        { x: 24000, y: 4200 },
        { x: 20000, y: 4200 },
      ],
    });
    expect(added.ok).toBe(true);
    expect(added.effect?.addedIds?.length).toBeGreaterThan(0);
    expect(executor.focus?.ids).toEqual(expect.arrayContaining([kitchen!.id, added.effect!.addedIds![0]!]));
    await executor.run("house_validate", {});
    executor.endTurn();
    expect(executor.history).toHaveLength(1);
    expect(Object.values(executor.model.elements).filter(isRoom).length).toBe(beforeRooms + 1);
    executor.revertLastTurn();
    expect(Object.values(executor.model.elements).filter(isRoom).length).toBe(beforeRooms);
  });

  it("can isolate a floor or show the whole house", async () => {
    const executor = new HeadlessExecutor({ model: structuredClone(buildSampleHouse()) });
    expect(executor.showAllLevels).toBe(true);
    await executor.run("editor_set_see_through", { seeThrough: true });
    expect(executor.showAllLevels).toBe(false);
    await executor.run("editor_set_see_through", { seeThrough: false });
    expect(executor.showAllLevels).toBe(true);
  });

  it("applies the same command types as every registered system", () => {
    expect(Object.keys(mergeCommandHandlers(ANALYSIS_SYSTEMS)).sort()).toEqual(
      Object.keys(mergeCommandHandlers(ENGINE_SYSTEMS)).sort(),
    );
  });
});
