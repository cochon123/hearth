import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@hearth/engine/src/core/samples";
import { buildSampleHouse } from "@hearth/engine/src/systems/sample";
import { ALL_KINDS, buildLedger, diffLedgers } from "@hearth/rules";
import { describeDiff, describeLedger, kindWords, ledgerKinds } from "./ledger";

const BANNED = /\b(diff|terminal|worktree|repo|repository|file|command|tool call|json|schema|api|commit|branch|regex|mcp)\b/i;

describe("the plain words", () => {
  it("has words for every kind and none of them is a coding word", () => {
    for (const kind of ALL_KINDS) {
      expect(kindWords(kind)).toBeTypeOf("string");
      expect(kindWords(kind), kind).not.toMatch(BANNED);
    }
  });

  it("lists the kinds in the ledger's own order", () => {
    expect(ledgerKinds()).toEqual(ALL_KINDS);
  });

  it("describes a ledger and a difference without coding words", () => {
    // The house with its services against the same plan with none: the difference removes debts (so the words for why a debt went are read too). Only these two are built: the sample house with
    // all its services is the one costly thing here (about 3 s of making it and 3 s of its ledger), and the plan without them costs next to nothing; a third house (the not-a-square plan, 3.5 s to
    // make and 9 s of ledger) added no word that these two do not use.
    const now = "2026-01-01T00:00:00.000Z";
    const a = buildLedger(buildSampleHouse(now));
    const b = buildLedger(createSampleHouse(now));
    const text = [...describeLedger(a), ...describeDiff(diffLedgers(a, b))].join("\n");
    expect(text).toMatch(/NOT ready/);
    expect(text).toMatch(/closed \d+, opened \d+/);
    expect(text).toMatch(/No longer owed, and why/);
    expect(text).not.toMatch(BANNED);
  });
});
