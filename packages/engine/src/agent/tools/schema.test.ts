import { describe, expect, it } from "vitest";
import { z } from "zod";
import { describeArgsError, emptyIdArgument, resolveNamedIds } from "./schema";

describe("tool argument errors", () => {
  it("names the field that is missing or wrong", () => {
    const schema = z.object({ position: z.object({ x: z.number(), y: z.number() }), levelId: z.string() });
    const missing = schema.safeParse({ levelId: "lvl" });
    expect(missing.success).toBe(false);
    if (!missing.success) expect(describeArgsError(missing.error)).toBe("Invalid input — position is required.");
    const wrong = schema.safeParse({ levelId: 3, position: { x: 1, y: 2 } });
    if (!wrong.success) expect(describeArgsError(wrong.error)).toMatch(/^Invalid input — levelId: /);
  });

  it("refuses an empty id instead of changing nothing", () => {
    expect(emptyIdArgument({ fixtureId: "f1", stackId: "" })).toMatch(/stackId is empty/);
    expect(emptyIdArgument({ fixtureId: "f1", stackId: "s1" })).toBeNull();
    expect(emptyIdArgument(undefined)).toBeNull();
  });
});

describe("names where ids are expected", () => {
  const model = {
    levels: [{ id: "lvl_g", name: "Ground" }, { id: "lvl_u", name: "Upper" }],
    elements: {
      room_1: { name: "Bedroom 4", levelId: "lvl_g" },
      wall_1: { name: "Wing west", levelId: "lvl_g" },
      wall_2: { name: "Stair", levelId: "lvl_g" },
      wall_3: { name: "Stair", levelId: "lvl_u" },
    },
  };

  it("resolves exact, unique names and storey names", () => {
    expect(resolveNamedIds(model, { roomId: "Bedroom 4", wallId: "wing_west", levelId: "Upper" })).toEqual({
      roomId: "room_1",
      wallId: "wall_1",
      levelId: "lvl_u",
    });
  });

  it("uses the named storey to settle a shared name, and leaves real ids and unknown names alone", () => {
    expect(resolveNamedIds(model, { wallId: "stair", levelId: "lvl_u" })).toEqual({ wallId: "wall_3", levelId: "lvl_u" });
    expect(resolveNamedIds(model, { wallId: "stair" })).toEqual({ wallId: "stair" });
    const args = { wallId: "wall_1", roomId: "Kitchen" };
    expect(resolveNamedIds(model, args)).toBe(args);
  });
});
