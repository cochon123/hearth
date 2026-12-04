import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { attachFindings } from "./attach";
import { houseFacts } from "./facts";
import { buildContext, type LedgerContext } from "./context";
import { GENERATORS, ON_BUILDING } from "./generators";
import { notCheckedKinds } from "./kinds";
import { Owed } from "./owed";
import type { Category, KindCounts, Ledger, LedgerSummary, Obligation } from "./types";

const CATEGORIES: Category[] = ["complete", "consistent", "correct", "buildable", "documented"];

function emptyCounts(): KindCounts {
  return { proven: 0, us: 0, provisional: 0, failed: 0, needsInput: 0 };
}

function count(into: KindCounts, o: Obligation): void {
  if (o.state === "failed") into.failed += 1;
  else if (o.state === "needs-input") into.needsInput += 1;
  else if (o.provisional) into.provisional += 1;
  else if (o.basis.jurisdiction === "us") into.us += 1;
  else into.proven += 1;
}

export function summarise(
  obligations: readonly Obligation[],
  extra: Pick<LedgerSummary, "notChecked" | "unownedBlocking" | "unownedOther" | "advice">,
): LedgerSummary {
  const byKind: LedgerSummary["byKind"] = {};
  const byCategory = Object.fromEntries(CATEGORIES.map((c) => [c, emptyCounts()])) as Record<Category, KindCounts>;
  const total = emptyCounts();
  for (const o of obligations) {
    count((byKind[o.kind] ??= emptyCounts()), o);
    count(byCategory[o.category], o);
    count(total, o);
  }
  return {
    total: obligations.length,
    proven: total.proven,
    provenUs: total.us,
    provisional: total.provisional,
    failed: total.failed,
    needsInput: total.needsInput,
    byKind,
    byCategory,
    ...extra,
  };
}

/**
 * Ready means every debt is proven on a named source: nothing failed, nothing waiting for an answer,
 * nothing provisional, no kind left unchecked, and no blocking finding without an owner. A proof on a US reference clause is
 * not a Canadian one, so none may be left: until step 2b gives Canadian records, a house whose proofs rest on the US codes is not ready.
 */
export function isReady(s: Pick<LedgerSummary, "failed" | "needsInput" | "provisional" | "provenUs" | "notChecked" | "unownedBlocking">): boolean {
  return s.failed === 0 && s.needsInput === 0 && s.provisional === 0 && s.provenUs === 0 && s.notChecked === 0 && s.unownedBlocking === 0;
}

/** Everything the house owes, and where each debt stands. */
export function buildLedger(model: HouseModel, context: LedgerContext = buildContext(model)): Ledger {
  const owed = new Owed();
  const forward = context.building?.forward;
  for (const generate of GENERATORS) {
    owed.fromShape = forward && !ON_BUILDING.has(generate) ? forward : null;
    generate(context, owed);
  }
  owed.fromShape = null;

  // The findings are said in the shape's ids (they are made for the editor): they are moved to the building's too, so each lands on the obligation it is about.
  const issues = forward ? context.issues.map((i) => ({ ...i, elementIds: i.buildingElementIds ?? i.elementIds.map(forward), ...(i.levelId ? { levelId: forward(i.levelId) } : {}), ...(i.roomId ? { roomId: forward(i.roomId) } : {}) })) : context.issues;
  const { advice, unowned } = attachFindings(owed.entries, issues, model, context.building?.back);
  const obligations = owed.entries.map((e) => e.obligation).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const notChecked = notCheckedKinds();
  const unownedBlocking = unowned.filter((u) => u.blocking).length;
  const summary = summarise(obligations, {
    notChecked: notChecked.length,
    unownedBlocking,
    unownedOther: unowned.length - unownedBlocking,
    advice: advice.length,
  });
  const facts = houseFacts(model, forward, context.building ? new Set(context.building.facts.structure.carrying) : undefined);
  if (context.building) {
    facts.ownerIds = context.building.ownerIds;
    facts.entryLevelIds = context.building.facts.storeys.filter((s) => s.stairAccess === "entry").map((s) => s.id);
  }
  return { version: 1, obligations, notChecked, unowned, advice, summary, facts, ready: isReady(summary) };
}
