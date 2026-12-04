import { describe, expect, it } from "vitest";
import { HeadlessExecutor } from "./headless-executor";
import { isBringUpToDateTool, trackNoOpApplyFeedback } from "./no-op-feedback";
import { buildSampleHouse } from "@/systems/sample";

describe("no-op apply feedback", () => {
  it("fails when every apply leaves the model unchanged", () => {
    const context = new HeadlessExecutor({ model: buildSampleHouse() }).context();
    context.apply = () => ({ addedIds: [], changedIds: [], removedIds: [] });
    const tracked = trackNoOpApplyFeedback(context);

    tracked.context.apply([], "No-op");
    const result = tracked.finish({ ok: true, text: "Applied the requested change" });

    expect(result.ok).toBe(false);
    expect(result.text).toContain("did not alter the house");
  });

  it("reports partial failure when a batch also changes the model", () => {
    const context = new HeadlessExecutor({ model: buildSampleHouse() }).context();
    const originalApply = context.apply;
    let calls = 0;
    context.apply = (commands, label) => {
      calls += 1;
      return calls === 1
        ? { addedIds: [], changedIds: [], removedIds: [] }
        : originalApply(commands, label);
    };
    const tracked = trackNoOpApplyFeedback(context);

    tracked.context.apply([], "First no-op");
    tracked.context.apply(
      [{ type: "house.setName", payload: { name: "Updated sample" } }],
      "Rename house",
    );
    const result = tracked.finish({ ok: true, text: "Applied the requested change" });

    expect(result.ok).toBe(false);
    expect(result.text).toContain("Some changes may have applied");
    expect(context.getModel().name).toBe("Updated sample");
  });
});

describe("bring-up-to-date actions", () => {
  it("treats connect-all and auto actions that change nothing as already done", () => {
    expect(isBringUpToDateTool("plumbing_supply_all_from_heater")).toBe(true);
    expect(isBringUpToDateTool("electrical_auto_wire_all")).toBe(true);
    expect(isBringUpToDateTool("hvac_auto_registers")).toBe(true);
    expect(isBringUpToDateTool("architecture_add_door")).toBe(false);
    expect(isBringUpToDateTool("house_install_wall")).toBe(false);
  });
});
