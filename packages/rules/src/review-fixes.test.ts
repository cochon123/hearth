import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { isBeam, isWall } from "@hearth/engine/src/core/model/guards";
import { isElectricalPanel } from "@hearth/engine/src/systems/electrical/elements";
import { isPlumbingRun } from "@hearth/engine/src/systems/plumbing/elements";
import { describe, expect, it } from "vitest";
import { BASIS } from "./basis";
import { matches } from "./defects/run";
import { sampleHouses } from "./defects/houses";
import { diffLedgers } from "./diff";
import { buildLedger } from "./ledger";
import { byCheck } from "./make";
import type { Ledger, Obligation } from "./types";

const [willowEntry, nasEntry] = sampleHouses();
const willow = willowEntry!.house;
const nas = nasEntry!.house;
const update = (id: string, patch: Record<string, unknown>) => ({ type: "element.update" as const, payload: { id, patch } });
const find = (l: Ledger, id: string): Obligation => l.obligations.find((o) => o.id === id)!;

describe("1. a slope is sourced only as far as the clause goes", () => {
  const run = Object.values(willow.elements).filter(isPlumbingRun).find((r) => r.runType === "drain" && r.slopePercent != null)!;
  const at = (slope: number | undefined) => {
    const l = buildLedger(applyCommandsToClone(willow, [update(run.id, { slopePercent: slope })]));
    return { fall: find(l, `plumbing.drain-fall:el:${run.id}`), limit: find(l, `plumbing.drain-fall-limit:el:${run.id}`) };
  };

  it("proves the least fall on the clause and the most fall only provisionally", () => {
    const { fall, limit } = at(run.diameterMm < 75 ? 2 : 1.5);
    expect(fall.state).toBe("proven");
    expect(fall.basis.kind).toBe("code");
    expect(fall.provisional).toBe(false);
    expect(limit.state).toBe("proven");
    expect(limit.basis.kind).toBe("rule-of-thumb");
    expect(limit.provisional).toBe(true);
  });
  it("fails each side on its own", () => {
    expect(at(0).fall.state).toBe("failed");
    expect(at(0).limit.state).toBe("proven");
    expect(at(9).fall.provisional).toBe(false);
    expect(at(9).limit.state).toBe("failed");
  });
  it("measures a drain with no fall given as the building has it, level, and the importer owes the missing fall", () => {
    // the building holds what the importer made of it: a drain with no drop (`run.slope-missing`: "brought in flat because it had no slope"), so the least fall is a gap that fails, never a question
    const l = buildLedger(applyCommandsToClone(willow, [update(run.id, { slopePercent: undefined })]));
    const { fall, limit } = { fall: find(l, `plumbing.drain-fall:el:${run.id}`), limit: find(l, `plumbing.drain-fall-limit:el:${run.id}`) };
    expect([fall.state, fall.measured, limit.state]).toEqual(["failed", 0, "proven"]);
    expect(find(l, `house.element-kept:el:${run.id}`).state).toBe("failed");
  });
});

describe("2. the difference only closes a debt that a real proof replaces", () => {
  it("does not count failed to provisional as closed (deleting an outside wall)", () => {
    const before = buildLedger(willow);
    const after = buildLedger(applyCommandsToClone(willow, [{ type: "element.remove", payload: { id: "gf_ext_n" } }]));
    const diff = diffLedgers(before, after);
    for (const c of diff.closed) {
      expect(c.after.state).toBe("proven");
      expect(c.after.provisional).toBe(false);
    }
    const softened = [...before.obligations].filter((o) => o.state === "failed").flatMap((o) => {
      const now = find(after, o.id);
      return now && now.state === "proven" && now.provisional ? [o.id] : [];
    });
    for (const id of softened) expect(diff.closed.map((c) => c.after.id)).not.toContain(id);
  });
  it("counts failed to provisional as changed, by construction", () => {
    const before = buildLedger(willow);
    const failedOne = before.obligations.find((o) => o.state === "failed")!;
    const soft = structuredClone(before);
    const o = find(soft, failedOne.id);
    Object.assign(o, { state: "proven", provisional: true, satisfy: null });
    const diff = diffLedgers(before, soft);
    expect(diff.closed).toHaveLength(0);
    expect(diff.changed.map((c) => c.after.id)).toContain(failedOne.id);
    const hard = structuredClone(before);
    Object.assign(find(hard, failedOne.id), { state: "proven", provisional: false, satisfy: null });
    expect(diffLedgers(before, hard).closed.map((c) => c.after.id)).toContain(failedOne.id);
  });
  it("reports a deeper beam as changed, not unchanged", () => {
    const beam = Object.values(nas.elements).find(isBeam)!;
    const a = buildLedger(applyCommandsToClone(nas, [update(beam.id, { depthMm: 300 })]));
    const b = buildLedger(applyCommandsToClone(nas, [update(beam.id, { depthMm: 400 })]));
    const diff = diffLedgers(a, b);
    expect(diff.changed.map((c) => c.after.id)).toContain(`structure.beam-size:el:${beam.id}`);
    expect(diff.unchanged).toBeLessThan(b.obligations.length);
  });
});

describe("3. a defect that names its subject is caught by that subject", () => {
  const onStorey = (id: string) => byCheck("structure.beam-size", { key: id, elementIds: [id], levelId: "L" }, BASIS.ruleOfThumb);
  const expectation = { kinds: ["structure.beam-size" as const], elementIds: ["a"], levelIds: ["L"] };
  it("does not take a neighbour's failure on the same storey", () => {
    expect(matches(onStorey("b"), expectation)).toBe(false);
    expect(matches(onStorey("a"), expectation)).toBe(true);
  });
  it("still takes a storey-wide match when the defect names no subject", () => {
    expect(matches(onStorey("b"), { kinds: ["structure.beam-size"], levelIds: ["L"] })).toBe(true);
  });
});

describe("4. ids are stable and cannot collide", () => {
  it("survives an electrical panel called house", () => {
    const panel = Object.values(willow.elements).find(isElectricalPanel)!;
    const house = applyCommandsToClone(willow, [{ type: "element.add", payload: { element: { ...panel, id: "house" } } }]);
    expect(house.elements["house"]).toBeDefined();
    const ledger = buildLedger(house);
    expect(find(ledger, "electrical.panel:house")).toBeDefined();
    expect(find(ledger, "electrical.panel:el:house")).toBeDefined();
  });
  it("gives wall-line bracing the same ids whatever order the elements are listed in", () => {
    const reversed: HouseModel = { ...willow, elements: Object.fromEntries(Object.entries(willow.elements).reverse()) };
    const ids = (m: HouseModel) => buildLedger(m).obligations.filter((o) => o.kind === "structure.lateral-bracing").map((o) => o.id);
    expect(ids(willow).length).toBeGreaterThan(0);
    expect(ids(reversed)).toEqual(ids(willow));
    void isWall;
  });
});

describe("5. what nobody checks is named", () => {
  it("lists joist bearing as not checked, and carries heating capacity as a named question for the heating designer, not as a pass", () => {
    const ledger = buildLedger(willow);
    expect(ledger.notChecked.map((n) => n.kind)).toContain("structure.joist-bearing");
    expect(ledger.notChecked.map((n) => n.kind)).not.toContain("hvac.heating-capacity");
    const heating = ledger.obligations.filter((o) => o.kind === "hvac.heating-capacity");
    expect(heating).toHaveLength(1);
    expect(heating[0]!.state).toBe("needs-input");
  });
});
