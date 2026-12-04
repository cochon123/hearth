import { isProvisional } from "./basis";
import { categoryOf, type ObligationKind } from "./kinds";
import type { Basis, Detail, Missing, Obligation, Satisfy, Test, Unit } from "./types";

/** What an obligation is about. `key` is what makes its id stable: same subject, same key. */
export interface Subject {
  key: string;
  elementIds: string[];
  levelId?: string | null;
  roomId?: string | null;
}

interface Measurement {
  measured: number | string | null;
  required: number | string | null;
  unit: Unit | null;
  test: Test | null;
  basis: Basis;
  trusts?: string[];
}

/**
 * `kind:key` for a debt about the house, a storey or a group; `kind:el:key` when the key is an element's own id,
 * so an element that happens to be called "house" can never collide with the whole-house debt.
 */
export function subjectId(kind: ObligationKind, subject: Subject): string {
  return subject.elementIds.includes(subject.key) ? `${kind}:el:${subject.key}` : `${kind}:${subject.key}`;
}

function build(
  kind: ObligationKind,
  subject: Subject,
  state: Obligation["state"],
  m: Measurement,
  detail: Detail,
  satisfy: Satisfy | null,
  missing: Missing[],
): Obligation {
  const trusts = m.trusts ?? [];
  return {
    id: subjectId(kind, subject),
    kind,
    category: categoryOf(kind),
    elementIds: subject.elementIds,
    levelId: subject.levelId ?? null,
    roomId: subject.roomId ?? null,
    state,
    measured: m.measured,
    required: m.required,
    unit: m.unit,
    test: m.test,
    basis: m.basis,
    provisional: state === "proven" && isProvisional(m.basis, trusts),
    detail,
    satisfy,
    missing,
    trusts,
    findings: [],
    findingElements: {},
  };
}

export function proven(kind: ObligationKind, subject: Subject, m: Measurement, detail: Detail = ok()): Obligation {
  return build(kind, subject, "proven", m, detail, null, []);
}

export function failed(kind: ObligationKind, subject: Subject, m: Measurement, detail: Detail, satisfy: Satisfy): Obligation {
  // A miss against a rule nobody has read is a question, never "not met" under a clause that was not read: the numbers are a stand-in's.
  if (m.basis.kind === "unverified-code") {
    return build(kind, subject, "needs-input", m, { code: "stand-in-missed", params: { ...detail.params, because: detail.code } }, null, [
      { what: `rule:${m.basis.record ?? "unread"}`, elementIds: subject.elementIds },
    ]);
  }
  return failedMeasured(kind, subject, m, detail, satisfy);
}

/** A measured design gap can fail its reference check even while local code verification is outstanding. */
export function failedMeasured(kind: ObligationKind, subject: Subject, m: Measurement, detail: Detail, satisfy: Satisfy): Obligation {
  return build(kind, subject, "failed", m, detail, satisfy, []);
}

export function needsInput(
  kind: ObligationKind,
  subject: Subject,
  m: Pick<Measurement, "basis"> & Partial<Measurement>,
  missing: Missing[],
  detail: Detail = { code: "missing", params: {} },
): Obligation {
  return build(
    kind,
    subject,
    "needs-input",
    {
      measured: m.measured ?? null,
      required: m.required ?? null,
      unit: m.unit ?? null,
      test: m.test ?? null,
      basis: m.basis,
      trusts: m.trusts,
    },
    detail,
    null,
    missing,
  );
}

export function ok(code = "met", params: Detail["params"] = {}): Detail {
  return { code, params };
}

/**
 * How much a measured number may miss by and still count, per unit: half a millimetre (or a volt-amp) where the
 * engine itself allows that, and only floating-point noise for everything else, so a fall of 4.004 % is not 4 %.
 */
const SLACK: Partial<Record<Unit, number>> = { mm: 0.5, mm2: 0.5, va: 0.5 };
const NOISE = 1e-9;

/**
 * Proven or failed by comparing one measured number with the required one.
 * `exact` is the unrounded number to compare when `measured` has been rounded to be read.
 */
export function compare(
  kind: ObligationKind,
  subject: Subject,
  m: Measurement & { measured: number; required: number; test: "at-least" | "at-most"; exact?: number; slack?: number },
  failure: { detail: Detail; satisfy: Satisfy; measuredAgainstStandIn?: boolean },
  passDetail: Detail = ok(),
): Obligation {
  const slack = m.slack ?? ((m.unit && SLACK[m.unit]) || NOISE);
  const value = m.exact ?? m.measured;
  const passes = m.test === "at-least" ? value >= m.required - slack : value <= m.required + slack;
  const { exact: _exact, slack: _slack, ...shown } = m;
  void _exact;
  void _slack;
  if (passes) return proven(kind, subject, shown, passDetail);
  const miss = failure.measuredAgainstStandIn ? failedMeasured : failed;
  return miss(kind, subject, shown, failure.detail, failure.satisfy);
}

/** Round to a sensible number of places for a value that will be read, not computed on. */
export function round(value: number, places = 1): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

/** The typed-in claim an obligation leans on when the engine measured nothing for it: that its own check found nothing. */
export const NO_FINDING = "check.no-finding";

/**
 * An obligation the engine tests only by looking for a problem. It stands as proven until a
 * finding lands on it (see `attach.ts`), and says so: with no measurement of its own it rests on
 * "the engine's check found nothing", which is never more than provisional.
 * Pass `measure` when the engine can also give the number.
 */
export function byCheck(
  kind: ObligationKind,
  subject: Subject,
  basis: Basis,
  measure?: { measured?: number | string; required?: number | string; unit: Unit; test: Test },
): Obligation {
  return proven(
    kind,
    subject,
    {
      measured: measure?.measured ?? null,
      required: measure?.required ?? null,
      unit: measure?.unit ?? null,
      test: measure?.test ?? null,
      basis,
      trusts: measure?.measured != null && measure.required != null ? [] : [NO_FINDING],
    },
    ok(measure?.measured != null && measure.required != null ? "met" : "no-finding"),
  );
}
