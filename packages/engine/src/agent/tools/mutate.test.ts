import { describe, expect, it, vi } from "vitest";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { forbiddenCopy, issuesPayload, issuesResultText, runMutating } from "./mutate";
import type { ToolContext } from "./types";
import { defineIssue } from "@/core/validation";
import { createEmptyHouse } from "@/core/samples/empty";

describe("issuesPayload", () => {
  it("groups findings and keeps sample titles free of coding words", () => {
    const issues = [
      defineIssue({
        code: "electrical.gfci.missing",
        systemId: "electrical",
        severity: "error",
        message: "Kitchen outlet is not protected.",
        elementIds: ["r1"],
        levelId: "L1",
      }),
      defineIssue({
        code: "electrical.gfci.missing",
        systemId: "electrical",
        severity: "error",
        message: "Bath outlet is not protected.",
        elementIds: ["r2"],
        levelId: "L1",
      }),
    ];
    const payload = issuesPayload(issues);
    expect(payload.errors).toBe(2);
    expect(payload.blocking).toBe(2);
    expect(payload.groups).toHaveLength(1);
    expect(payload.groups?.[0]?.count).toBe(2);
    expect(payload.sample[0]?.toLowerCase()).toMatch(/outlet/);
    expect(JSON.stringify(payload)).not.toMatch(/\b(diff|terminal|worktree|repo|file|command|tool call)\b/i);
    expect(issuesResultText(issues)).toBe("Checked the plan · 2 need a fix");
  });
});

describe("empty mutation requests", () => {
  it("reports a no-change success without invoking the house reducer", async () => {
    const apply = vi.fn();
    const ctx = { apply } as unknown as ToolContext;
    const result = await runMutating(ctx, [], "Add rooms", "Added rooms");
    expect(result).toMatchObject({ ok: true, modelChanged: false, text: "Nothing needed changing; it is already in place." });
    expect(apply).not.toHaveBeenCalled();
  });
});

const bedroomOnGround = {
  type: "architecture.addRoom" as const,
  payload: {
    id: "gf_room_bedroom_2",
    levelId: "lvl_ground",
    name: "Bedroom 2",
    roomType: "bedroom" as const,
    polygon: [
      { x: 20000, y: 200 },
      { x: 24000, y: 200 },
      { x: 24000, y: 4200 },
      { x: 20000, y: 4200 },
    ],
  },
};

describe("unknown storey", () => {
  it("refuses a bedroom on a storey the open house does not have", async () => {
    const apply = vi.fn();
    const ctx = { getModel: () => createEmptyHouse(), apply } as unknown as ToolContext;
    const result = await runMutating(ctx, [bedroomOnGround], "Add a bedroom", "Added a bedroom");
    expect(result.ok).toBe(false);
    expect(result.text).toBe('Element "gf_room_bedroom_2" references unknown level "lvl_ground"');
    expect(apply).not.toHaveBeenCalled();
  });

  it("accepts that bedroom when the same step adds the storey first", async () => {
    const apply = vi.fn(() => ({ addedIds: ["gf_room_bedroom_2"], changedIds: [], removedIds: [] }));
    const ctx = {
      getModel: () => createEmptyHouse(),
      apply,
      validate: async () => [],
    } as unknown as ToolContext;
    const result = await runMutating(
      ctx,
      [
        {
          type: "level.add",
          payload: {
            level: { id: "lvl_ground", name: "Ground", elevationMm: 0, heightMm: 2700, order: 1 },
          },
        },
        bedroomOnGround,
      ],
      "Add a storey",
      "Added a bedroom",
    );
    expect(result.ok).toBe(true);
    expect(apply).toHaveBeenCalledOnce();
  });
});

describe("house_batch", () => {
  it("fails an incomplete wall without changing the house", async () => {
    const house = createEmptyHouse();
    const executor = new HeadlessExecutor({ model: structuredClone(house) });
    const result = await executor.run("house_batch", {
      add: [
        {
          id: "wall_bad",
          kind: "wall",
          levelId: house.levels[0]!.id,
          a: { x: 0, y: 0 },
          b: { x: 4000, y: 0 },
          thicknessMm: 100,
          wallRole: "internal",
        },
      ],
    });
    expect(result.ok).toBe(false);
    expect(result.text).toBe("That wall is not complete enough to put on the plan: systemId, heightMm, isLoadBearing are missing.");
    expect(forbiddenCopy(result.text)).toBe(false);
    expect(executor.model.elements["wall_bad"]).toBeUndefined();
  });
});
