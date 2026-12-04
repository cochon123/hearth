import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { editorTools } from "@/agent/tools/editor";
import { exploreTools } from "./explore";
import type { ToolContext } from "@/agent/tools/types";
import { VIEW_HELD_STEP, wasViewHeld } from "@/agent/tools/view-held";

function heldContext(moves: string[]): ToolContext {
  const house = buildSampleHouse();
  return {
    getModel: () => house,
    supportsCapture: () => true,
    viewHeld: () => true,
    setLevel: () => moves.push("level"),
    setView: () => moves.push("view"),
    setSystem: () => moves.push("system"),
    setShowAllLevels: () => moves.push("floors"),
    focus: () => moves.push("focus"),
    highlight: (ids: string[]) => moves.push(`highlight:${ids.join(",")}`),
  } as unknown as ToolContext;
}

describe("view moves while the person looks around", () => {
  it("holds every view move back and says so in the chat", async () => {
    const moves: string[] = [];
    const ctx = heldContext(moves);
    const levelId = ctx.getModel().levels[0]!.id;
    const calls: [string, unknown][] = [
      ["editor_set_level", { levelId }],
      ["editor_set_view", { view: "three" }],
      ["editor_set_see_through", { seeThrough: true }],
      ["editor_set_system", { systemId: "plumbing" }],
    ];
    for (const [name, args] of calls) {
      const def = editorTools.find((tool) => tool.name === name)!;
      const result = await def.run(ctx, args);
      expect(wasViewHeld(result), name).toBe(true);
      expect(def.summarize(args, result)).toBe(VIEW_HELD_STEP);
    }
    const goTo = exploreTools.find((tool) => tool.name === "explore_go_to")!;
    const walked = await goTo.run(ctx, { target: { kind: "entrance" } });
    expect(goTo.summarize({}, walked)).toBe(VIEW_HELD_STEP);
    expect(moves).toEqual([]);
  });

  it("still marks what it would have framed", async () => {
    const moves: string[] = [];
    const focus = editorTools.find((tool) => tool.name === "editor_focus")!;
    const result = await focus.run(heldContext(moves), { ids: ["a", "b"] });
    expect(wasViewHeld(result)).toBe(true);
    expect(moves).toEqual(["highlight:a,b"]);
  });
});
