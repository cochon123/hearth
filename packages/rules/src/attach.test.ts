import type { Issue } from "@hearth/engine/src/core/validation/types";
import { describe, expect, it } from "vitest";
import { attachFindings } from "./attach";
import { BASIS } from "./basis";
import { byCheck } from "./make";
import type { OwedEntry } from "./owed";

const issue = (over: Partial<Issue>): Issue => ({ id: "x.1", systemId: "architecture", severity: "error", message: "m", elementIds: ["a"], ...over }) as Issue;

describe("findings that meet the ledger", () => {
  it("lists a blocking finding no obligation takes as unowned", () => {
    const { unowned } = attachFindings([], [issue({ id: "new.thing.a", code: "new.thing" })]);
    expect(unowned).toHaveLength(1);
    expect(unowned[0]).toMatchObject({ code: "new.thing", blocking: true });
  });

  it("lists information as advice, never as proof", () => {
    const { advice, unowned } = attachFindings([], [issue({ severity: "info", code: "hvac.duct.long" })]);
    expect(advice).toHaveLength(1);
    expect(unowned).toHaveLength(0);
  });

  it("fails a proven obligation when a finding lands on it, and says where the failure came from", () => {
    const obligation = byCheck("wall.fit", { key: "a", elementIds: ["a"] }, BASIS.ruleOfThumb);
    const entry: OwedEntry = { obligation, anchors: ["a"] };
    const { unowned } = attachFindings([entry], [issue({ id: "arch.wall.short.a", code: "arch.wall.short" })]);
    expect(unowned).toHaveLength(0);
    expect(obligation.state).toBe("failed");
    expect(obligation.detail.code).toBe("engine-finding");
    expect(obligation.provisional).toBe(false);
  });
});
