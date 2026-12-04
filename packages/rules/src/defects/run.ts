import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { buildLedger } from "../ledger";
import type { Ledger, Obligation } from "../types";
import { DEFECTS } from "./library";
import type { Defect, DefectInstance, Expectation } from "./types";

export type Result =
  /** An obligation on the expected element and kind went from proven (or absent) to failed or needing input. */
  | "caught"
  /** The house was changed and no such obligation changed. */
  | "missed"
  /** The house has nothing of that kind to break. */
  | "not-applicable"
  /** The engine refused the change, so the house is the same. Not counted either way. */
  | "no-effect"
  /**
   * The very debt the defect breaks was already not met (or waiting) before it, in the sample's own design. The defect cannot make it worse
   * in kind, so it is no fair test on this house: listed on its own, counted neither as caught nor as missed.
   */
  | "already-failing";

export interface Outcome {
  defectId: string;
  area: Defect["area"];
  houseId: string;
  result: Result;
  what: string;
  /** The obligations that caught it: ids. */
  caughtBy: string[];
  /** True when every obligation that caught it is a failed debt the importer holds for the member (`house.element-kept`): the house could not keep the change, and says so. */
  byImporterDebt: boolean;
  /** True when every obligation that caught it failed only because one of today's findings landed on it, not by its own measurement. */
  onlyByFinding: boolean;
  /** True when the only thing that caught it is a question under a Canadian rule nobody has read (the electrical rules), not a "not met". */
  asQuestion: boolean;
  /** Today's checks: did they raise anything new because of the defect, and was it a blocking finding? */
  newFindings: number;
  newBlocking: number;
  /** Did the ledger also gain something it did not have before (worse state anywhere)? */
  worsenedAnywhere: number;
}

/** Does a finding attached to this obligation name the element, in the elements it carries itself? */
function names(o: Obligation, elementId: string, only?: ReadonlySet<string>): boolean {
  return o.findings.some((f) => (!only || only.has(f)) && (o.findingElements[f] ?? []).includes(elementId));
}

export function matches(o: Obligation, e: Expectation): boolean {
  if (!e.kinds.includes(o.kind)) return false;
  const subjects = e.elementIds ?? [];
  const byFinding = (e.findingMentions ?? []).some((id) => names(o, id));
  // A defect that names its subject is caught by that subject's own debt, never by a neighbour's on the same storey.
  if (subjects.length > 0) return subjects.some((id) => o.elementIds.includes(id) || o.roomId === id) || byFinding;
  // An obligation about the whole house (no element, no storey) is about every place a defect can be.
  const houseWide = o.elementIds.length === 0 && o.levelId === null;
  const byLevel = (e.levelIds ?? []).length > 0 && (houseWide || (o.levelId !== null && (e.levelIds ?? []).includes(o.levelId)));
  return byLevel || byFinding;
}

const RANK = { proven: 0, "needs-input": 1, failed: 2 } as const;

/** Obligations that are worse after than before: new and open, or in a worse state than they were (proven, then waiting, then failed). */
export function worsened(before: Ledger, after: Ledger): Obligation[] {
  const was = new Map(before.obligations.map((o) => [o.id, o]));
  return after.obligations.filter((o) => {
    if (o.state === "proven") return false;
    const prior = was.get(o.id);
    return !prior || RANK[o.state] > RANK[prior.state];
  });
}

/**
 * Fresh findings on an already open obligation. An element seed needs evidence naming its member.
 * A storey seed can also add evidence to an obligation explicitly about that whole storey.
 */
export function freshlyEvidenced(before: Ledger, after: Ledger, subjects: readonly string[], storeys: readonly string[] = []): Obligation[] {
  if (subjects.length === 0 && storeys.length === 0) return [];
  const was = new Map(before.obligations.map((o) => [o.id, new Set(o.findings)]));
  return after.obligations.filter((o) => {
    if (o.state === "proven") return false;
    const seen = was.get(o.id);
    const fresh = new Set(o.findings.filter((f) => !seen?.has(f)));
    if (fresh.size === 0) return false;
    if (subjects.length > 0) return subjects.some((id) => names(o, id, fresh));
    return o.elementIds.length === 0 && o.levelId !== null && storeys.includes(o.levelId);
  });
}

/**
 * Why the importer holds a member back, as the debt says it: every loss it recorded (`lossEvidence`: the codes) and whether the member is dropped from the house (`removed`) or kept. Two
 * debts on one member with the same causes are the same debt, whatever the seed did to the drawing; a new code, or a member that went from kept to dropped, is a failure the seed made.
 */
export function causesOf(o: Obligation): { codes: Set<string>; removed: boolean } {
  const params = o.detail.params as Record<string, unknown>;
  const codes = new Set<string>();
  try {
    for (const entry of JSON.parse(String(params.lossEvidence ?? "[]")) as [string, string][]) codes.add(String(entry[0]));
  } catch {
    // an evidence that is not readable says nothing but the code the debt names
  }
  if (typeof params.loss === "string") codes.add(params.loss);
  return { codes, removed: params.removed === 1 };
}

/** The failed importer debts of a ledger on a member, by the member. */
function debtsOn(ledger: Ledger, member: string): Obligation[] {
  return ledger.obligations.filter((o) => o.kind === "house.element-kept" && o.state === "failed" && o.elementIds[0] === member);
}

/**
 * The failed importer debts the seed made fresh on the members it names: new, or on a member that already had one with a cause it did not have (a new loss code) or that went from kept to dropped.
 * A debt with the same causes as before is not the seed's: the member was held back already.
 */
export function freshDebts(before: Ledger, after: Ledger, members: readonly string[]): Obligation[] {
  const fresh: Obligation[] = [];
  for (const member of members) {
    const was = debtsOn(before, member);
    const seen = new Set(was.flatMap((o) => [...causesOf(o).codes]));
    const wasDropped = was.some((o) => causesOf(o).removed);
    for (const o of debtsOn(after, member)) {
      const now = causesOf(o);
      if (was.length === 0 || [...now.codes].some((c) => !seen.has(c)) || (now.removed && !wasDropped)) fresh.push(o);
    }
  }
  return fresh;
}

export function judge(before: Ledger, after: Ledger, instance: DefectInstance): { caughtBy: string[]; byImporterDebt: boolean; onlyByFinding: boolean; asQuestion: boolean; worsenedAnywhere: number } {
  const bad = worsened(before, after);
  const named = [...(instance.expect.elementIds ?? []), ...(instance.expect.findingMentions ?? [])];
  const evidenced = freshlyEvidenced(before, after, named, instance.expect.levelIds).filter((o) => !bad.includes(o));
  // A failed debt the importer holds for the member the defect broke is a catch: what the importer cannot keep of the change (a beam moved off its supports, a post it re-sizes) is owed on that member, and
  // the ledger keeps the house from being ready by it. The debt must be the seed's own: new, or with a cause (a loss code, the member dropped) the member's debt did not have before.
  const owed = freshDebts(before, after, instance.expect.elementIds ?? []);
  const hits = [...new Set([...bad, ...evidenced].filter((o) => matches(o, instance.expect)).concat(owed))];
  // Every obligation that caught it is a question under a Canadian rule nobody has read: a debt, but not "not met".
  const asQuestion = hits.length > 0 && hits.every((o) => o.state === "needs-input" && o.basis.kind === "unverified-code");
  return { caughtBy: hits.map((o) => o.id), asQuestion, byImporterDebt: hits.length > 0 && hits.every((o) => o.kind === "house.element-kept"), onlyByFinding: hits.length > 0 && hits.every((o) => o.detail.code === "engine-finding" || evidenced.includes(o)), worsenedAnywhere: bad.length };
}

/** Only a surviving failure with the same causes is an existing failure of the member. */
function hasUnchangedFailure(before: Ledger, after: Ledger, expected: Expectation): boolean {
  const relevant = (o: Obligation) => o.state !== "proven" && (matches(o, expected)
    || (o.kind === "house.element-kept" && o.state === "failed" && (expected.elementIds ?? []).includes(o.elementIds[0] ?? "")));
  const was = before.obligations.filter(relevant);
  const now = new Map(after.obligations.filter(relevant).map((o) => [o.id, o]));
  return was.length > 0 && was.length === now.size && was.every((prior) => {
    const current = now.get(prior.id);
    if (!current || current.state !== prior.state) return false;
    if (prior.kind === "house.element-kept") {
      const old = causesOf(prior);
      const next = causesOf(current);
      return old.removed === next.removed && old.codes.size === next.codes.size && [...old.codes].every((code) => next.codes.has(code));
    }
    return prior.detail.code === current.detail.code
      && prior.findings.length === current.findings.length && prior.findings.every((f) => current.findings.includes(f))
      && prior.missing.length === current.missing.length
      && prior.missing.every((m) => current.missing.some((item) => item.what === m.what && item.elementIds.join() === m.elementIds.join()));
  });
}

export function runDefect(defect: Defect, houseId: string, house: HouseModel, before: Ledger): Outcome {
  const base = { defectId: defect.id, area: defect.area, houseId, caughtBy: [], byImporterDebt: false, onlyByFinding: false, asQuestion: false, newFindings: 0, newBlocking: 0, worsenedAnywhere: 0 };
  const instance = defect.plan(house, before);
  if (!instance) return { ...base, result: "not-applicable", what: "" };
  const broken = applyCommandsToClone(house, instance.commands);
  if (JSON.stringify(broken.elements) === JSON.stringify(house.elements) && JSON.stringify(broken.levels) === JSON.stringify(house.levels)) {
    return { ...base, result: "no-effect", what: instance.what };
  }
  const after = buildLedger(broken);
  const { caughtBy, byImporterDebt, onlyByFinding, asQuestion, worsenedAnywhere } = judge(before, after, instance);
  const seen = new Set(before.obligations.flatMap((o) => o.findings));
  const fresh = new Set<string>();
  for (const o of after.obligations) for (const f of o.findings) if (!seen.has(f)) fresh.add(f);
  const knownUnowned = new Set(before.unowned.map((u) => u.issueId));
  const freshUnowned = after.unowned.filter((u) => !knownUnowned.has(u.issueId));
  return {
    ...base,
    result: caughtBy.length > 0 ? "caught" : hasUnchangedFailure(before, after, instance.expect) ? "already-failing" : "missed",
    what: instance.what,
    caughtBy,
    byImporterDebt,
    onlyByFinding,
    asQuestion,
    worsenedAnywhere,
    newFindings: fresh.size + freshUnowned.length,
    newBlocking: freshUnowned.filter((u) => u.blocking).length,
  };
}

export interface NamedHouse {
  id: string;
  house: HouseModel;
}

export function runAll(houses: readonly NamedHouse[], defects: readonly Defect[] = DEFECTS): Outcome[] {
  const out: Outcome[] = [];
  for (const h of houses) {
    const before = buildLedger(h.house);
    for (const d of defects) out.push(runDefect(d, h.id, h.house, before));
  }
  return out;
}

export function catchRate(outcomes: readonly Outcome[]): { caught: number; missed: number; rate: number } {
  const caught = outcomes.filter((o) => o.result === "caught").length;
  const missed = outcomes.filter((o) => o.result === "missed").length;
  return { caught, missed, rate: caught + missed === 0 ? 0 : caught / (caught + missed) };
}
