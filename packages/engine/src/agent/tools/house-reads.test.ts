// This test checks a whole house: the architecture check reads the compiler's building, which the checks package gives the engine.
import "@hearth/checks";
import { describe, expect, it } from "vitest";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { toolResultTextForModel } from "@/agent/tools/capture";
import { createSampleHouse } from "@/core/samples/two-storey";

describe("house reads stay small and helpful", () => {
  it("inspects every storey's rooms once, without repeating the summary as data", async () => {
    const house = createSampleHouse("2026-01-01T00:00:00.000Z");
    const executor = new HeadlessExecutor({ model: house });
    const result = await executor.run("house_inspect", {});
    expect(result.data).toBeUndefined();
    const summary = JSON.parse(result.text) as { rooms: { levelId: string }[] };
    expect(new Set(summary.rooms.map((room) => room.levelId)).size).toBe(house.levels.length);
    expect(toolResultTextForModel(result).length).toBeLessThan(16_000);
  });

  it("lists by the short kind and names the kinds when nothing matches", async () => {
    const executor = new HeadlessExecutor({ model: createSampleHouse() });
    const rooms = await executor.run("house_list_elements", { kind: "room" });
    expect((rooms.data as { count: number }).count).toBeGreaterThan(5);
    const none = await executor.run("house_list_elements", { kind: "sauna" });
    expect(none.text).toMatch(/^Nothing matched\. Kinds in this house: .*wall/);
  });

  it("opens several elements in one call", async () => {
    const house = createSampleHouse();
    const ids = Object.keys(house.elements).slice(0, 3);
    const executor = new HeadlessExecutor({ model: house });
    const result = await executor.run("house_get_element", { ids: [...ids, "nope"] });
    expect(result.ok).toBe(true);
    expect((result.data as { elements: unknown[] }).elements).toHaveLength(3);
    expect(result.text).toMatch(/not on the plan: nope/);
    expect((await executor.run("house_get_element", {})).ok).toBe(false);
  });

  it("keeps check and repair results short", async () => {
    const executor = new HeadlessExecutor({ model: createSampleHouse() });
    expect(toolResultTextForModel(await executor.run("house_validate", {})).length).toBeLessThan(10_000);
    const repair = await executor.run("house_repair", {});
    expect(toolResultTextForModel(repair).length).toBeLessThan(10_000);
    expect((repair.data as { reviewRequired: unknown[] }).reviewRequired.length).toBeLessThanOrEqual(10);
  });
});

describe("room changes report the real size", () => {
  it("tells the model the size a room ended up with", async () => {
    const executor = new HeadlessExecutor({ model: createSampleHouse() });
    const result = await executor.run("house_update_element", {
      id: "gf_room_study",
      patch: { polygon: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2000 }, { x: 0, y: 2000 }] },
    });
    expect(result.ok).toBe(true);
    expect((result.data as { roomSizes: string[] }).roomSizes[0]).toMatch(/^Study: 3(\.00)? m × 2(\.00)? m overall, 6(\.0)? m²$/);
  });
});

describe("removing", () => {
  it("never reports removing a storey or an unknown id", async () => {
    const house = createSampleHouse();
    const executor = new HeadlessExecutor({ model: house });
    const storey = await executor.run("house_remove_elements", { ids: [house.levels[0]!.id] });
    expect(storey).toMatchObject({ ok: false, text: expect.stringMatching(/house_remove_level/) });
    const mixed = await executor.run("house_remove_elements", { ids: ["gf_room_study", "nope"] });
    expect(mixed.ok).toBe(true);
    expect(mixed.text).toBe("Removed 1 item; not removed: nope");
    expect(mixed.changes?.sentence).toBe("Removed Study; not removed: nope");
    expect(executor.model.elements.gf_room_study).toBeUndefined();
  });
});
