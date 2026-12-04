// This test checks a whole house: the architecture check reads the compiler's building, which the checks package gives the engine.
import "@hearth/checks";
import { describe, expect, it } from "vitest";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { runAllValidation } from "@/core/registry";
import { createSampleHouse } from "@/core/samples/two-storey";
import { isIssueBlocking } from "@/core/validation";
import { ENGINE_SYSTEMS } from "@/systems/analysis-registry";
import type { HouseModel } from "@/core/model/types";
import { transformHouseCommands } from "./transform-house";

function geometry(model: HouseModel): string {
  return JSON.stringify(
    Object.values(model.elements).map((el) => {
      const rec = el as unknown as Record<string, unknown>;
      return [rec.a, rec.b, rec.position, rec.polygon, rec.swing, rec.surface].map((v) => JSON.stringify(v));
    }),
  );
}

describe("house_transform", () => {
  it("mirrors the sample house and back again, flipping door swings", async () => {
    const house = createSampleHouse("2026-01-01T00:00:00.000Z");
    const executor = new HeadlessExecutor({ model: house });
    const result = await executor.run("house_transform", { mirror: "left-right" });
    expect(result.ok).toBe(true);
    const door = Object.values(house.elements).find((el) => el.kind === "door")!;
    const mirroredDoor = executor.model.elements[door.id] as typeof door & { swing: string };
    expect(mirroredDoor.swing).not.toBe((door as typeof door & { swing: string }).swing);
    const blocking = (m: HouseModel) => runAllValidation(m, ENGINE_SYSTEMS).filter(isIssueBlocking).length;
    expect(blocking(executor.model)).toBe(blocking(house));
    await executor.run("house_transform", { mirror: "left-right" });
    expect(geometry(executor.model)).toBe(geometry(house));
  });

  it("turns the house a full circle in quarter turns", async () => {
    const house = createSampleHouse("2026-01-01T00:00:00.000Z");
    const executor = new HeadlessExecutor({ model: house });
    for (let i = 0; i < 4; i += 1) await executor.run("house_transform", { rotateDeg: 90 });
    expect(geometry(executor.model)).toBe(geometry(house));
  });

  it("asks for a mirror or a turn", async () => {
    const executor = new HeadlessExecutor({ model: createSampleHouse() });
    const result = await executor.run("house_transform", {});
    expect(result.ok).toBe(false);
    expect(transformHouseCommands(createSampleHouse(), { mirror: "front-back", ids: ["missing"] })).toEqual([]);
  });

  it("carries a selected wall's doors, windows and wall finishes with it", () => {
    const house = createSampleHouse("2026-01-01T00:00:00.000Z");
    const door = Object.values(house.elements).find((el) => el.kind === "door")! as { id: string; wallId: string };
    const commands = transformHouseCommands(house, { mirror: "left-right", ids: [door.wallId] });
    const updated = new Set(commands.map((command) => (command.payload as { id: string }).id));
    expect(updated.has(door.wallId)).toBe(true);
    expect(updated.has(door.id)).toBe(true);
  });
});

