/**
 * What a house owes, and whether each debt is proven, failed, or still open.
 *
 * Everything here is data: codes and numbers, never sentences. `words.ts` is the
 * only place that turns them into English.
 */
import type { HouseFacts } from "./facts";
import type { ObligationKind } from "./kinds";

/** The three, and only three, ways an obligation can stand. */
export type ObligationState = "proven" | "failed" | "needs-input";

/** The five things D5 says "ready" is made of. */
export type Category = "complete" | "consistent" | "correct" | "buildable" | "documented";

/**
 * Where a requirement comes from.
 * - `code`: a named clause the engine already cites.
 * - `rule-of-thumb`: the engine says so itself, or applies a plain limit with no clause behind it.
 * - `unknown`: nothing in the engine says where the number came from.
 *
 * `jurisdiction` is recorded as it stands today: the engine mixes Alberta ceilings with
 * US electrical and plumbing codes. Nothing here is tidied.
 */
export interface Basis {
  /**
   * - `code`: a rule record whose text was read in the code (a verified record). The only kind that can prove.
   * - `unverified-code`: a rule record for a Canadian rule whose text was not read; provisional at best.
   * - `rule-of-thumb`: the engine says so itself, or applies a plain limit with no clause behind it.
   * - `unknown`: nothing in the engine says where the number came from.
   */
  kind: "code" | "unverified-code" | "rule-of-thumb" | "unknown";
  /** The document, edition and clause. Null unless there is a record. */
  source: string | null;
  /** Whose rule: "alberta" (an Alberta edition), "canada" (a national code, in force in Alberta), "us" (a US code), or null when there is none. */
  jurisdiction: "alberta" | "canada" | "us" | null;
  /** The rule record this rests on, if any. */
  record?: string | null;
  /** For a rule that was not read: where the numbers actually come from, e.g. "US stand-in NEC 210.20; Canadian Rule 8-104 not read". Every number measured against it is that stand-in's. */
  standIn?: string | null;
}

/** How a measured value is compared with the required one. */
export type Test = "at-least" | "at-most" | "within" | "equals" | "present";

/** A value and what it is a value of. A short closed list, so words can be chosen from it. */
export type Unit =
  | "mm"
  | "mm2"
  | "m2"
  | "m3"
  | "percent"
  | "ratio"
  | "count"
  | "fixture-units"
  | "va"
  | "amp"
  | "awg"
  | "cfm"
  | "lps"
  | "watt"
  | "degree"
  | "u-value"
  | "yes-no";

export interface Detail {
  /** Short stable code, e.g. `beam.too-shallow`, `no-finding`, `engine-finding`. */
  code: string;
  params: Record<string, number | string>;
}

/** What would satisfy a failed obligation. Data again: a code and the numbers it needs. */
export interface Satisfy {
  code: string;
  params: Record<string, number | string>;
}

export interface Obligation {
  /** Stable: the same house gives the same id, and an unrelated edit leaves it alone. */
  id: string;
  kind: ObligationKind;
  category: Category;
  /** The elements it is about, in a fixed order. */
  elementIds: string[];
  levelId: string | null;
  roomId: string | null;
  state: ObligationState;
  measured: number | string | null;
  required: number | string | null;
  unit: Unit | null;
  test: Test | null;
  basis: Basis;
  /**
   * Proven, but resting on a rule of thumb, on no stated source, or on something an
   * author typed that the checker could not work out. Counted apart from a sourced proof.
   */
  provisional: boolean;
  detail: Detail;
  /** Failed only: what would satisfy it. */
  satisfy: Satisfy | null;
  /** Needs input only: exactly what is missing. */
  missing: Missing[];
  /**
   * Typed-in facts the engine could not check and this result still leans on,
   * e.g. `wall.isLoadBearing`. Empty when everything was measured.
   */
  trusts: string[];
  /** Ids of today's findings that were attached to this obligation. */
  findings: string[];
  /** For each of those findings, the elements the finding itself named. A finding's subject is read from here, never from its dotted id. */
  findingElements: Record<string, string[]>;
}

export interface Missing {
  /** What is missing, e.g. `house.location`, `site.lot`, `run.slope`. */
  what: string;
  elementIds: string[];
}

/** A kind D5 requires and this package does not check yet. Named, never silent. */
export interface NotChecked {
  kind: ObligationKind;
  category: Category;
  /** Why not: a short stable code. */
  why: "no-calculation" | "no-model" | "not-written";
}

/** A finding from today's checks that no obligation took. */
export interface UnownedFinding {
  issueId: string;
  code: string;
  systemId: string;
  severity: "error" | "warning" | "info";
  blocking: boolean;
  elementIds: string[];
  levelId: string | null;
}

/** A finding that is advice, not a debt. Listed so nothing is dropped; never counted as proof. */
export interface AdviceNote {
  issueId: string;
  code: string;
  systemId: string;
  elementIds: string[];
  levelId: string | null;
}

export interface KindCounts {
  /** Proven on a named clause that is not a US one (today: the Alberta ceiling-height rule), measured. */
  proven: number;
  /** Proven on a US reference clause (NEC, IPC, IBC, IRC). Passing it says nothing about Canadian compliance. */
  us: number;
  /** Proven, but provisional. */
  provisional: number;
  failed: number;
  needsInput: number;
}

export interface LedgerSummary {
  total: number;
  /** Proven on a named clause that is not a US one. */
  proven: number;
  /** Proven on a US reference clause: counted apart, and never read as Canadian proof. */
  provenUs: number;
  provisional: number;
  failed: number;
  needsInput: number;
  byKind: Partial<Record<ObligationKind, KindCounts>>;
  byCategory: Record<Category, KindCounts>;
  notChecked: number;
  unownedBlocking: number;
  unownedOther: number;
  advice: number;
}

export interface Ledger {
  version: 1;
  /** Every obligation, sorted by id. */
  obligations: Obligation[];
  notChecked: NotChecked[];
  unowned: UnownedFinding[];
  advice: AdviceNote[];
  summary: LedgerSummary;
  /** What each element was, so that this ledger can be compared with another without the houses behind them. */
  facts: HouseFacts;
  /**
   * True only when nothing failed, nothing needs input, nothing is provisional,
   * nothing is not checked, and no blocking finding is unowned.
   */
  ready: boolean;
}

/**
 * Why an obligation is in the first ledger and not in the second. A debt never just vanishes: either the thing it was about
 * is gone (and what it held up is still owed by something else), or the thing now owes something different because it
 * was retyped or no longer carries load, or the house no longer has what the debt was about. Anything else is
 * `dropped-without-proof`: nothing the ledger can show explains it, so it counts against readiness and never as closed.
 */
export type RetiredCode =
  | "owner-removed"
  | "storey-removed"
  | "no-longer-owed-by-type"
  | "no-longer-carrying"
  | "duty-moved"
  | "condition-ended"
  | "now-kept"
  | "left-out"
  | "dropped-without-proof";

export interface Retired {
  obligation: Obligation;
  code: RetiredCode;
  /** It was failed or waiting for an answer when it went: it was not met, it was removed. */
  wasOpen: boolean;
  /** For a regrouped duty: the obligation that took it, and only when every surviving wall of the old line stands in it. */
  movedTo: string[];
  /** For a removed wall that carried load: the walls on its storey that carry weight now, did not before, and that the plan itself demands (a wall that only got a flag is not listed). Not a claim about where its weight went. */
  newlyNeeded: string[];
  /** What the element was and what it is now, when that is the reason. */
  from: string | null;
  to: string | null;
}

/**
 * What changed between two ledgers, by stable id.
 * - `closed`: was failed or needs input, is now proven on a named source (not provisional).
 * - `opened`: a new obligation that is failed or needs input.
 * - `added`: a new obligation that is already proven.
 * - `worsened`: was proven, is now failed or needs input.
 * - `changed`: any other difference in what the obligation says: state, provisional, measured or required value, basis, missing or trusted facts.
 * - `removed`: no longer owed, each with the reason (see `Retired`).
 * - `droppedWithoutProof`: the removed ones that have no reason. They block readiness in the difference.
 */
export interface LedgerDiff {
  closed: ObligationChange[];
  opened: Obligation[];
  added: Obligation[];
  worsened: ObligationChange[];
  changed: ObligationChange[];
  removed: Retired[];
  droppedWithoutProof: Retired[];
  /** Obligations that are the same on both sides. */
  unchanged: number;
  unowned: { added: UnownedFinding[]; removed: UnownedFinding[] };
  notChecked: { added: NotChecked[]; removed: NotChecked[] };
  readyBefore: boolean;
  /** True only when the new ledger is ready and no debt was dropped without proof on the way. */
  readyAfter: boolean;
  /** Whether the new ledger on its own says ready. */
  readyAfterLedger: boolean;
}

export interface ObligationChange {
  before: Obligation;
  after: Obligation;
}
