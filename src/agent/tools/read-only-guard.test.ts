import { describe, expect, it } from "vitest";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { isReadOnlyTool } from "@/agent/tools/registry";
import { buildSampleHouse } from "@/systems/sample";

describe("cross-house tool guard", () => {
  it("treats reads as read-only and writes as mutating", () => {
    for (const tool of [
      "house_inspect",
      "house_validate",
      "house_list_elements",
      "house_quantities",
      "house_design_guide",
      "layout_resolve",
      "editor_set_level",
      "editor_set_view",
      "editor_focus",
    ]) {
      expect(isReadOnlyTool(tool), tool).toBe(true);
    }
    for (const tool of ["house_set_name", "house_set_description", "house_batch", "layout_place"]) {
      expect(isReadOnlyTool(tool), tool).toBe(false);
    }
    expect(isReadOnlyTool("no_such_tool")).toBe(false);
  });

  it("rejects switching to a storey from another house without moving the view", async () => {
    const executor = new HeadlessExecutor({ model: buildSampleHouse() });
    const before = executor.levelId;
    const result = await executor.run("editor_set_level", { levelId: "lvl_other_house" });
    expect(result.ok).toBe(false);
    expect(executor.levelId).toBe(before);
  });

  it("rejects focusing a storey from another house", async () => {
    const executor = new HeadlessExecutor({ model: buildSampleHouse() });
    const result = await executor.run("editor_focus", { levelId: "lvl_other_house" });
    expect(result.ok).toBe(false);
    expect(executor.focus).toBeNull();
  });
});
