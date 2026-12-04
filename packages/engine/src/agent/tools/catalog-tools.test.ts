import "@hearth/checks";
import { describe, expect, it, vi } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import { finishesTimelineText, toolsFromCatalog } from "./catalog-tools";
import type { ToolContext } from "./types";
import { createReduce } from "@/core/commands/reducer";
import type { Command } from "@/core/commands/types";
import { forbiddenCopy } from "./mutate";
import { isWall } from "@/core/model/guards";
import { buildSampleHouse } from "@/systems/sample";
import { resolveWallFaceRoom } from "./finish-words";

describe("catalog mutation tools", () => {
  it("asks for a panel instead of reporting that auto circuiting succeeded", async () => {
    const model = createEmptyHouse();
    const apply = vi.fn();
    const tool = toolsFromCatalog().find((candidate) => candidate.name === "electrical_auto_circuit");
    expect(tool).toBeDefined();
    const context = { getModel: () => model, apply } as unknown as ToolContext;

    const result = await tool!.run(context, {});

    expect(result).toMatchObject({
      ok: false,
      modelChanged: false,
      text: "Add an electrical panel before creating circuits.",
    });
    expect(apply).not.toHaveBeenCalled();
  });

  it("reports when drawing-mode electrical placement adds nothing", async () => {
    const model = createEmptyHouse();
    const apply = vi.fn();
    const context = { getModel: () => model, activeLevelId: () => model.levels[0]!.id, apply, drawsStepByStep: () => true } as unknown as ToolContext;
    const tool = toolsFromCatalog().find((candidate) => candidate.name === "electrical_auto_place");
    expect(tool).toBeDefined();
    const result = await tool!.run(context, { levelId: model.levels[0]!.id });

    expect(result).toMatchObject({
      ok: true,
      modelChanged: false,
      text: "No electrical devices were needed on this level; its rooms already have them, or it has no rooms yet.",
    });
    expect(apply).not.toHaveBeenCalled();
  });

  it("reports when drawing-mode HVAC placement adds nothing", async () => {
    const model = createEmptyHouse();
    const apply = vi.fn();
    const context = { getModel: () => model, activeLevelId: () => model.levels[0]!.id, apply, drawsStepByStep: () => true } as unknown as ToolContext;
    const tool = toolsFromCatalog().find((candidate) => candidate.name === "hvac_auto_registers");
    expect(tool).toBeDefined();
    const result = await tool!.run(context, { levelId: model.levels[0]!.id });

    expect(result).toMatchObject({
      ok: true,
      modelChanged: false,
      text: "No air registers were needed on this level; its conditioned rooms already have them, or it has none yet.",
    });
    expect(apply).not.toHaveBeenCalled();
  });
});

describe("structure framing tool", () => {
  it("frames a stripped house in plain words and changes nothing the second time", async () => {
    const { framedHouse, withoutBearingFlags } = await import("@/core/structure/test-fixtures");
    let model = withoutBearingFlags(framedHouse());
    const apply = vi.fn((commands: Command[]) => {
      for (const command of commands) model = createReduce()(model, command);
      return { addedIds: [], changedIds: [], removedIds: [] };
    });
    const context = { getModel: () => model, activeLevelId: () => "lvl_g", apply, validate: () => [] } as unknown as ToolContext;
    const tool = toolsFromCatalog().find((candidate) => candidate.name === "structure_auto_frame");
    expect(tool).toBeDefined();

    const first = await tool!.run(context, {});
    expect(first.ok).toBe(true);
    expect(first.text).toMatch(/walls now carry/);
    expect(forbiddenCopy(first.text)).toBe(false);
    expect(apply).toHaveBeenCalled();

    const calls = apply.mock.calls.length;
    const second = await tool!.run(context, {});
    expect(second).toMatchObject({ ok: true, modelChanged: false });
    expect(second.text).toMatch(/already holds together/);
    expect(apply.mock.calls.length).toBe(calls);
  });
});

describe("finishes timeline", () => {
  it("says a wall was painted sky blue", () => {
    const house = buildSampleHouse();
    const wall = Object.values(house.elements).find((el) => isWall(el) && resolveWallFaceRoom(house, el.id, "left"));
    expect(wall && isWall(wall)).toBe(true);
    if (!wall || !isWall(wall)) return;
    const text = finishesTimelineText(house, "finishes.set", {
      hostId: wall.id,
      surface: "left",
      materialId: "paint-matte",
      color: "#87ceeb",
    });
    expect(text).toMatch(/^Painted the .+ wall sky blue$/);
    expect(finishesTimelineText(house, "architecture.addWall", {})).toBeNull();
  });
});
