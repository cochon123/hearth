import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { runAllValidation } from "@hearth/engine/src/core/registry";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { isIssueBlocking } from "@hearth/engine/src/core/validation/code";
import { isWall } from "@hearth/engine/src/core/model/guards";
import { sortedLevels } from "@hearth/engine/src/core/model/types";
import { describe, expect, it } from "vitest";
import { sampleHouses } from "./defects/houses";
import { ALL_KINDS, KIND_DEFINITIONS, notCheckedKinds } from "./kinds";
import { buildLedger, isReady } from "./ledger";
import { diffLedgers, diffCounts } from "./diff";
import type { Ledger } from "./types";

const houses = sampleHouses();
const willow = houses[0]!.house;
const ledgers = new Map<string, Ledger>(houses.map((h) => [h.id, buildLedger(h.house)]));

describe("the ledger", () => {
  it("gives every obligation a unique, stable id and one of three states", () => {
    for (const [, ledger] of ledgers) {
      const ids = ledger.obligations.map((o) => o.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect([...ids].sort()).toEqual(ids);
      for (const o of ledger.obligations) expect(["proven", "failed", "needs-input"]).toContain(o.state);
    }
  });

  it("gives the same house the same ledger, and keeps ids after an unrelated edit", () => {
    const again = buildLedger(willow);
    expect(again.obligations.map((o) => [o.id, o.state])).toEqual(ledgers.get("willow")!.obligations.map((o) => [o.id, o.state]));
    // A new name is nothing a building depends on.
    const renamed = applyCommandsToClone(willow, [{ type: "house.setName", payload: { name: "Another name" } }]);
    const after = buildLedger(renamed);
    expect(diffLedgers(ledgers.get("willow")!, after).unchanged).toBe(after.obligations.length);
  });

  it("carries a measured value, a required value, a unit and a basis on every proof with its own measurement", () => {
    const measured = ledgers.get("willow")!.obligations.filter((o) => o.state === "proven" && o.trusts.length === 0);
    expect(measured.length).toBeGreaterThan(0);
    for (const o of measured) {
      expect(o.measured).not.toBeNull();
      expect(o.required).not.toBeNull();
      expect(o.unit).not.toBeNull();
      expect(o.basis.kind).toBeTypeOf("string");
    }
  });

  it("says what is missing on every obligation that needs input, and what would satisfy every failure", () => {
    for (const [, ledger] of ledgers) {
      for (const o of ledger.obligations) {
        if (o.state === "needs-input") expect(o.missing.length).toBeGreaterThan(0);
        if (o.state === "failed") expect(o.satisfy).not.toBeNull();
        if (o.state === "proven") expect(o.missing).toEqual([]);
      }
    }
  });

  it("counts a result resting on a rule of thumb apart from a sourced proof", () => {
    const s = ledgers.get("willow")!.summary;
    const sourced = ledgers.get("willow")!.obligations.filter((o) => o.state === "proven" && !o.provisional);
    expect(sourced.every((o) => o.basis.kind === "code" && o.trusts.length === 0)).toBe(true);
    expect(s.proven + s.provenUs).toBe(sourced.length);
    expect(s.provenUs).toBe(sourced.filter((o) => o.basis.jurisdiction === "us").length);
    expect(s.provisional).toBeGreaterThan(0);
    for (const o of ledgers.get("willow")!.obligations.filter((x) => x.provisional)) {
      expect(o.basis.kind !== "code" || o.trusts.length > 0).toBe(true);
    }
  });

  it("names every kind it does not check, so nothing passes by silence", () => {
    const missing = ALL_KINDS.filter((k) => !KIND_DEFINITIONS[k].implemented);
    expect(missing.length).toBeGreaterThan(0);
    for (const [, ledger] of ledgers) expect(ledger.notChecked.map((n) => n.kind)).toEqual(missing);
    expect(notCheckedKinds().map((n) => n.kind)).toEqual(missing);
    // Every D5 category appears in the list of kinds, including the one with nothing implemented yet.
    expect(new Set(ALL_KINDS.map((k) => KIND_DEFINITIONS[k].category))).toEqual(new Set(["complete", "consistent", "correct", "buildable", "documented"]));
  });

  it("never says less than today's checks: every finding is on an obligation, listed as unowned, or listed as advice", () => {
    let total = 0;
    for (const h of houses) {
      const ledger = ledgers.get(h.id)!;
      const accounted = new Set([
        ...ledger.obligations.flatMap((o) => o.findings),
        ...ledger.unowned.map((u) => u.issueId),
        ...ledger.advice.map((a) => a.issueId),
      ]);
      const issues = runAllValidation(h.house, ANALYSIS_SYSTEMS);
      total += issues.length;
      for (const issue of issues) expect(accounted.has(issue.id), issue.id).toBe(true);
      // And a blocking finding on an obligation fails it: the ledger is never kinder than the checks.
      for (const issue of issues.filter(isIssueBlocking)) {
        const owners = ledger.obligations.filter((o) => o.findings.includes(issue.id));
        if (owners.length > 0) expect(owners.some((o) => o.state !== "proven"), issue.id).toBe(true);
      }
    }
    expect(total).toBeGreaterThan(0);
  });

  it("is not ready on any sample house", () => {
    for (const [, ledger] of ledgers) expect(ledger.ready).toBe(false);
  });

  it("is ready only when nothing failed, waits, is provisional, unchecked or unowned", () => {
    const ok = { failed: 0, needsInput: 0, provisional: 0, provenUs: 0, notChecked: 0, unownedBlocking: 0 };
    expect(isReady(ok)).toBe(true);
    for (const key of Object.keys(ok) as (keyof typeof ok)[]) expect(isReady({ ...ok, [key]: 1 })).toBe(false);
  });

  it("owes what a wall owes by what rests on it, never by a mark: clearing every mark changes nothing, and nothing leans on a flag", () => {
    const ledger = ledgers.get("willow")!;
    expect(ledger.obligations.filter((o) => o.kind === "structure.load-path").length).toBeGreaterThan(0);
    expect(ledger.obligations.some((o) => o.trusts.includes("wall.isLoadBearing"))).toBe(false);
    expect(ledger.obligations.some((o) => (o.kind as string) === "structure.bearing-declared")).toBe(false);
    const bearing = Object.values(willow.elements).filter(isWall).filter((w) => w.isLoadBearing);
    expect(bearing.length).toBeGreaterThan(0);
    const unflagged = applyCommandsToClone(willow, bearing.map((w) => ({ type: "structure.setLoadBearing" as const, payload: { wallId: w.id, isLoadBearing: false } })));
    // (the importer reads a mark when it rests a beam: a beam whose end rests on nothing else is left out, and is owed as such. What a wall owes by what rests on it does not move.)
    const diff = diffLedgers(ledger, buildLedger(unflagged));
    const carrying = new Set(["structure.load-path", "structure.footing", "structure.lintel", "structure.lintel-size", "structure.lintel-bearing", "structure.lateral-bracing"]);
    const moved = [...diff.opened, ...diff.worsened.map((c) => c.after), ...diff.removed.map((r) => r.obligation), ...diff.changed.map((c) => c.after)].filter((o) => carrying.has(o.kind));
    expect(moved.map((o) => o.id)).toEqual([]);
  });

  it("reports a failure when a header is taken out, with the wanted value, and the difference shows it by id", () => {
    const before = ledgers.get("not-a-square")!;
    const nas = houses[1]!.house;
    const door = Object.values(nas.elements).find((e) => (e.kind === "door" || e.kind === "window") && (e as { lintel?: unknown }).lintel && (e as { widthMm: number }).widthMm > 1200);
    expect(door).toBeDefined();
    const after = buildLedger(applyCommandsToClone(nas, [{ type: "element.update", payload: { id: door!.id, patch: { lintel: undefined } } }]));
    const diff = diffLedgers(before, after);
    expect(diff.opened.length + diff.worsened.length).toBeGreaterThan(0);
    const back = diffLedgers(after, before);
    // Putting the header back replaces the debt with a proof that rests on a rule of thumb: that is a change, not a closed debt.
    expect(diffCounts(back).closed).toBe(0);
    expect(diffCounts(back).changed).toBeGreaterThan(0);
    expect(sortedLevels(nas).length).toBeGreaterThan(1);
  });
});
