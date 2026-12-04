import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { GROUND, UPPER, houseOf, rectPoly, roof, shell, wall } from "@hearth/engine/src/core/structure/test-fixtures";
import { isRoom } from "@hearth/engine/src/core/model/guards";
import { sleepingFurnishings } from "./facts";
import { isElectricalDevice } from "@hearth/engine/src/systems/electrical/elements";
import { describe, expect, it, vi } from "vitest";
import { sampleHouses } from "./defects/houses";
import { RETIRE_DEFECTS, runRetireAll } from "./defects/retire";
import { diffLedgers } from "./diff";
import { buildLedger } from "./ledger";
import { describeDiff } from "@hearth/words/ledger";
import type { Ledger } from "./types";

// A sweep over the sample houses: 30 s on a quiet machine, 69 s in a full run with the machine at load 20. It asserts what the check says, not a time.
vi.setConfig({ testTimeout: 300_000 });

const [willowEntry, nasEntry] = sampleHouses();
const willow = willowEntry!.house;
const remove = (id: string) => ({ type: "element.remove" as const, payload: { id } });
const update = (id: string, patch: Record<string, unknown>) => ({ type: "element.update" as const, payload: { id, patch } });

describe("a debt never just vanishes: the difference says why", () => {
  it("explains a deleted smoke alarm as the thing being gone, and keeps the room's own debt open", () => {
    const before = buildLedger(willow);
    // The alarms of one bedroom, all taken away.
    const instance = RETIRE_DEFECTS.find((d) => d.id === "delete-smoke-alarm")!.plan(willow, before)!;
    const gone = instance.commands.map((c) => (c.payload as { id: string }).id);
    expect(gone.every((id) => Object.values(willow.elements).filter(isElectricalDevice).some((d) => d.id === id))).toBe(true);
    const after = buildLedger(applyCommandsToClone(willow, [...instance.commands]));
    const diff = diffLedgers(before, after);
    expect(diff.removed.length).toBeGreaterThan(0);
    expect(diff.removed.every((r) => r.code === "owner-removed")).toBe(true);
    expect(diff.droppedWithoutProof).toEqual([]);
    // Every debt that went was one of the alarms' own. The bedroom's did not go: it is owed, and no longer met.
    expect(diff.removed.every((r) => r.obligation.elementIds.some((id) => gone.includes(id)))).toBe(true);
    expect(after.obligations.some((o) => o.kind === "electrical.smoke-alarm" && o.state !== "proven")).toBe(true);
  });

  it("explains a retyped bedroom, once the bed is out of it, as no longer owing a way out, naming the old and new type", () => {
    const bedroom = Object.values(willow.elements).filter(isRoom).find((r) => r.roomType === "bedroom" && sleepingFurnishings(willow, r).length > 0)!;
    const after = buildLedger(applyCommandsToClone(willow, [...sleepingFurnishings(willow, bedroom).map(remove), update(bedroom.id, { roomType: "closet" })]));
    const diff = diffLedgers(buildLedger(willow), after);
    const egress = diff.removed.find((r) => r.obligation.kind === "room.egress" && r.obligation.elementIds.includes(bedroom.id))!;
    expect(egress.code).toBe("no-longer-owed-by-type");
    expect([egress.from, egress.to]).toEqual(["bedroom", "closet"]);
    expect(diff.droppedWithoutProof).toEqual([]);
    expect(diff.closed.map((c) => c.after.id)).not.toContain(egress.obligation.id);
  });

  it("says which walls carry the weight now when a bearing wall that carried it is removed", () => {
    // The wall at y=5000 is removed; the plan then needs the unmarked wall at y=6000 to carry the roof.
    const house = houseOf([
      ...shell(GROUND, "g", 10000, 10000),
      ...shell(UPPER, "u", 10000, 10000),
      wall("target", UPPER, { x: 0, y: 5000 }, { x: 10000, y: 5000 }, "internal", true),
      wall("replacement", UPPER, { x: 0, y: 6000 }, { x: 10000, y: 6000 }, "internal", false),
      wall("below_replacement", GROUND, { x: 0, y: 6000 }, { x: 10000, y: 6000 }, "internal", true),
      roof("roof", UPPER, rectPoly(0, 0, 10000, 10000), "gable"),
    ]);
    // A wall carries by what rests on it, and the building says the roof here rests on the wall at y=6000 already: the mark on the wall at y=5000 is not believed. The wall that carried is the one the
    // house says carried before the change, so the "before" is set to say it (what is tested is how a removal is told, not how the building finds what carries).
    const before = buildLedger(house);
    before.facts.elements.target = { ...before.facts.elements.target!, carries: true };
    before.facts.elements.replacement = { ...before.facts.elements.replacement!, carries: false };
    const diff = diffLedgers(before, buildLedger(applyCommandsToClone(house, [remove("target")])));
    const gone = diff.removed.filter((r) => r.obligation.elementIds.includes("target"));
    expect(gone.length).toBeGreaterThan(0);
    expect(gone.every((r) => r.code === "owner-removed")).toBe(true);
    expect(gone.every((r) => r.newlyNeeded.includes("replacement"))).toBe(true);
    expect(describeDiff(diff).join("\n")).toContain("the plan now needs replacement to carry weight");
  });

  it("says the roof that asked for a wall to carry load is why that debt ended", () => {
    const diff = diffLedgers(buildLedger(willow), buildLedger(applyCommandsToClone(willow, Object.values(willow.elements).filter((e) => e.kind === "roof").map((r) => remove(r.id)))));
    expect(diff.droppedWithoutProof).toEqual([]);
    expect(diff.removed.some((r) => r.code === "no-longer-carrying")).toBe(true);
  });

  it("reads as dropped without proof when the thing is still there, unchanged, and its debt is gone", () => {
    const before = buildLedger(willow);
    const target = before.obligations.find((o) => o.kind === "room.way-in")!;
    const after: Ledger = { ...before, obligations: before.obligations.filter((o) => o.id !== target.id), ready: true };
    const diff = diffLedgers(before, after);
    expect(diff.droppedWithoutProof.map((r) => r.obligation.id)).toEqual([target.id]);
    expect(diff.removed[0]!.code).toBe("dropped-without-proof");
    expect(diff.closed).toEqual([]);
    // The new ledger on its own says ready, the difference does not.
    expect(diff.readyAfterLedger).toBe(true);
    expect(diff.readyAfter).toBe(false);
    expect(describeDiff(diff).join("\n")).toContain("dropped without proof 1");
  });

  it("does not drop a whole-house debt while the house still has what it is about", () => {
    const before = buildLedger(willow);
    const target = before.obligations.find((o) => o.kind === "plumbing.sewer")!;
    const after: Ledger = { ...before, obligations: before.obligations.filter((o) => o.id !== target.id) };
    expect(diffLedgers(before, after).removed[0]!.code).toBe("dropped-without-proof");
  });

  it("ends a whole-house debt only when the house no longer has what it is about", () => {
    const fixtureIds = Object.values(willow.elements).filter((e) => e.kind === "plumbing.fixture").map((e) => e.id);
    const stripped = applyCommandsToClone(willow, fixtureIds.map(remove));
    const diff = diffLedgers(buildLedger(willow), buildLedger(stripped));
    const sewer = diff.removed.find((r) => r.obligation.kind === "plumbing.sewer");
    expect(sewer?.code).toBe("condition-ended");
  });

  it("never counts a retired debt as closed, on any of the retirement defects, in any sample house", () => {
    const outcomes = runRetireAll(sampleHouses());
    const applied = outcomes.filter((o) => o.result !== "not-applicable");
    expect(applied.length).toBeGreaterThan(15);
    expect(applied.filter((o) => o.result === "missed")).toEqual([]);
    expect(new Set(RETIRE_DEFECTS.map((d) => d.id)).size).toBe(RETIRE_DEFECTS.length);
    void nasEntry;
  });
});
