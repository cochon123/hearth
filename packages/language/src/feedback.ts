/**
 * Everything the house says back after a change. Nothing is capped and nothing is rounded away: each problem comes
 * with a stable id, the exact place, the measured value and the one it must reach; and the result is a difference
 * from where the turn started, taken from the readiness ledger.
 */
// the ledger reads the compiler's building: loading the checks is what lets a house be checked
import "@hearth/checks";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { buildContext, buildingIdsOf, buildLedger, diffLedgers, type Ledger, type LedgerDiff, type Obligation, type UnownedFinding } from "@hearth/rules";
import { feedbackWords } from "@hearth/words/feedback";
import { basisWords, kindWords, leftOutWords, ledgerWords, satisfyWords as ledgerSatisfyWords } from "@hearth/words/ledger";
import { assignNames } from "./names";
import type { Json } from "./value";

// The AI always reads English, whatever language the person speaks.
const EN = "en" as const;
const t = (code: Parameters<typeof feedbackWords.t>[0], values?: Parameters<typeof feedbackWords.t>[1]) => feedbackWords.t(code, values, EN);

function valueWords(value: number | string | null, unit: string | null): string {
  if (value === null) return ledgerWords.t("value.not-measured", undefined, EN);
  if (unit === "yes-no") return value === 1 ? ledgerWords.t("value.yes", undefined, EN) : ledgerWords.t("value.no", undefined, EN);
  const u = unit ? (feedbackWords.get(`unit.${unit}`, undefined, EN) ?? unit) : "";
  return `${value}${u ? (u === "%" || u === "°" ? u : ` ${u}`) : ""}`;
}

export interface Place {
  /** Names of the pieces it is about, as they are written in the house text. */
  pieces: string[];
  storey: string | null;
  room: string | null;
}

export interface Problem {
  /** Stable: the same problem keeps this id until it is solved. */
  id: string;
  state: "failed" | "needs-input";
  /** What is required, in words. */
  what: string;
  place: Place;
  measured: number | string | null;
  required: number | string | null;
  unit: string | null;
  test: string | null;
  /** What would satisfy it, when the rules know. */
  toFix: string | null;
  /** What is not known yet, when it waits for an answer. */
  missing: string[];
  /** What the usual checks said about it, in their own words (distinct sentences). */
  says: string[];
  rule: string;
}

/** What the usual checks said about each finding, by finding id: their own words, with the numbers they measured. */
export type FindingNotes = ReadonlyMap<string, string>;

/** A house's ledger together with the checks' own explanation of every finding in it. */
export interface Analysis {
  ledger: Ledger;
  notes: FindingNotes;
  /** A building id of the ledger as the id the shape draws it by (the ledger names things by the building's). Absent: the ids are the shape's. */
  back?: (id: string) => string;
}

export function analyse(model: HouseModel): Analysis {
  const context = buildContext(model);
  const notes = new Map<string, string>();
  for (const issue of context.issues) {
    const say = [issue.message, issue.suggestion].filter(Boolean).join(" ");
    if (say) notes.set(issue.id, say.replace(/\s+/g, " ").trim());
  }
  return { ledger: buildLedger(model, context), notes, ...(context.building ? { back: context.building.back } : {}) };
}

export interface Namer {
  piece(id: string): string;
  storey(id: string): string;
  /** An obligation's id with the piece or storey it is made of named as the person knows it (`wall.fit:el:x000_brace` is said by the handle `000_brace` has). */
  obligation(id: string): string;
}

/** Names pieces as the person knows them. The ledger's ids are the building's (a wall the model cut into pieces is one wall of the shape), so an id is taken back to the shape's before it is named. */
export function namerFor(model: HouseModel): Namer {
  const names = assignNames(model);
  const back = buildingIdsOf(model)?.back ?? ((id: string) => id);
  const piece = (id: string) => names.elements.get(back(id)) ?? names.levels.get(back(id)) ?? id;
  const storey = (id: string) => names.levels.get(back(id)) ?? id;
  return {
    piece,
    storey,
    // the id of an obligation is `kind:el:<piece>`, `kind:level:<storey>`, or a key of its own that is not made of one
    obligation: (id) => {
      const of = /^(.*?):el:(.+)$/.exec(id);
      if (of) return `${of[1]}:el:${piece(of[2]!)}`;
      const level = /^(.*?):level:(.+)$/.exec(id);
      return level ? `${level[1]}:level:${storey(level[2]!)}` : id;
    },
  };
}

function satisfyWords(o: Obligation): string | null {
  return o.satisfy ? ledgerSatisfyWords(o, EN) : null;
}

export function problemOf(o: Obligation, namer: Namer, notes: FindingNotes = new Map()): Problem {
  const says = [...new Set(o.findings.map((id) => notes.get(id)).filter((s): s is string => Boolean(s)))];
  // a piece the importer held back says why, in its own words (there is no finding behind it)
  if (o.kind === "house.element-kept") says.unshift(leftOutWords(o, EN));
  return {
    id: namer.obligation(o.id),
    state: o.state === "failed" ? "failed" : "needs-input",
    what: kindWords(o.kind, EN),
    place: {
      pieces: o.elementIds.map((id) => namer.piece(id)),
      storey: o.levelId ? namer.storey(o.levelId) : null,
      room: o.roomId ? namer.piece(o.roomId) : null,
    },
    measured: o.measured,
    required: o.required,
    unit: o.unit,
    test: o.test,
    toFix: o.satisfy?.code === "clear-finding" && says.length ? null : satisfyWords(o),
    missing: o.missing.map((m) => m.what),
    says,
    rule: basisWords(o.basis, EN),
  };
}

export function problemLine(p: Problem): string {
  const where = [p.place.room && t("line.room", { room: p.place.room }), p.place.storey && t("line.storey", { storey: p.place.storey }), p.place.pieces.length && t("line.pieces", { pieces: p.place.pieces.join(", ") })].filter(Boolean).join(" · ");
  const measured = valueWords(p.measured, p.unit);
  const required = valueWords(p.required, p.unit);
  const value =
    p.state === "failed" && (p.measured !== null || p.required !== null)
      ? ` · ${p.test ? t("line.measured-test", { measured, test: feedbackWords.get(`test.${p.test}`, undefined, EN) ?? p.test, required }) : t("line.measured", { measured, required })}`
      : "";
  const missing = p.state === "needs-input" && p.missing.length ? ` · ${t("line.not-known", { missing: p.missing.join("; ") })}` : "";
  const fix = p.toFix ? ` · ${t("line.to-fix", { fix: p.toFix })}` : "";
  const says = p.says.length ? ` · ${t("line.says", { says: p.says.join(" | ") })}` : "";
  return `- ${p.id} · ${p.what}${where ? ` · ${where}` : ""}${value}${missing}${says}${fix} · ${t("line.rule", { rule: p.rule })}`;
}

/** Everything the house still owes. */
export function openProblems(analysis: Analysis, model: HouseModel): Problem[] {
  const namer = namerFor(model);
  return analysis.ledger.obligations.filter((o) => o.state !== "proven").map((o) => problemOf(o, namer, analysis.notes));
}

/** The same, as plain data for a script's `house.problems()`. */
export function allProblems(analysis: Analysis, model: HouseModel): Json {
  return openProblems(analysis, model) as unknown as Json;
}

function unownedLine(u: UnownedFinding, namer: Namer): string {
  return `- ${u.issueId} · ${u.code}${u.levelId ? ` · ${t("line.storey", { storey: namer.storey(u.levelId) })}` : ""}${u.elementIds.length ? ` · ${t("line.pieces", { pieces: u.elementIds.map((id) => namer.piece(id)).join(", ") })}` : ""} · ${t("line.unowned")}`;
}

/** The pieces this turn added: in the house now, not in the house where the turn started. */
export function addedSince(start: HouseModel, now: HouseModel): ReadonlySet<string> {
  return new Set(Object.keys(now.elements).filter((id) => !(id in start.elements)));
}

export interface Difference {
  text: string;
  counts: {
    closed: number;
    opened: number;
    /** Of `opened`: owed by a piece this turn added, so the request itself implies it. Zero when the turn's pieces are not known. */
    openedByAdded: number;
    worsened: number;
    changed: number;
    noLongerOwed: number;
    droppedWithoutProof: number;
    openNow: number;
    openAtStart: number;
    unchanged: number;
  };
  opened: Problem[];
  worsened: Problem[];
}

/**
 * The ledger now against the ledger where the turn started, in full.
 *
 * The ledger's own categories are kept apart in the words, because they mean different things to the person asking:
 * - opened, owed by a piece this turn added: what the request itself implies (a new office owes a smoke alarm and outlets);
 * - opened, on a piece that was already there: the change created a debt for something nobody asked about;
 * - got worse: it was met when the turn started and is not now. This is the one that is a regression, whatever caused it.
 */
export function describeDifference(start: Ledger, now: Analysis, namer: Namer, added?: ReadonlySet<string>): Difference {
  const notes = now.notes;
  const diff: LedgerDiff = diffLedgers(start, now.ledger);
  const open = (l: Ledger) => l.obligations.filter((o) => o.state !== "proven").length;
  const nowLedger = now.ledger;
  // Only a debt that is about new pieces alone comes with the request. One that also names a piece that was already there
  // (an existing wall's bracing line, regrouped under a new wall's id) is listed with the debts on existing pieces.
  // (`added` is the shape's ids; the ledger's are the building's)
  const shape = now.back ?? ((id: string) => id);
  const ownedByAdded = (o: Obligation) =>
    Boolean(added) && (o.elementIds.length > 0 ? o.elementIds.every((id) => added!.has(shape(id))) : o.roomId !== null && added!.has(shape(o.roomId)));
  const openedByAdded = diff.opened.filter(ownedByAdded);
  const openedElsewhere = diff.opened.filter((o) => !ownedByAdded(o));
  const counts = {
    closed: diff.closed.length,
    opened: diff.opened.length,
    openedByAdded: openedByAdded.length,
    worsened: diff.worsened.length,
    changed: diff.changed.length,
    noLongerOwed: diff.removed.length,
    droppedWithoutProof: diff.droppedWithoutProof.length,
    openNow: open(nowLedger),
    openAtStart: open(start),
    unchanged: diff.unchanged,
  };
  const opened = diff.opened.map((o) => problemOf(o, namer, notes));
  const worsened = diff.worsened.map((c) => problemOf(c.after, namer, notes));
  const lines: string[] = [];
  const split = added && counts.opened ? t("difference.split", { byAdded: counts.openedByAdded, elsewhere: counts.opened - counts.openedByAdded }) : "";
  lines.push(
    t("difference.header", {
      closed: counts.closed,
      opened: counts.opened,
      split,
      worsened: counts.worsened,
      worse: counts.worsened ? t("difference.worse-note") : "",
      changed: counts.changed,
      noLongerOwed: counts.noLongerOwed,
      dropped: counts.droppedWithoutProof,
      openNow: counts.openNow,
      openAtStart: counts.openAtStart,
    }),
  );
  const section = (title: string, rows: string[]) => {
    if (rows.length) lines.push("", `${title} (${rows.length}):`, ...rows);
  };
  const line = (o: Obligation) => problemLine(problemOf(o, namer, notes));
  if (added) {
    section(t("difference.owed-by-added"), openedByAdded.map(line));
    section(t("difference.owed-elsewhere"), openedElsewhere.map(line));
  } else {
    section(t("difference.opened"), diff.opened.map(line));
  }
  section(
    t("difference.worsened"),
    diff.worsened.map((c) => `${line(c.after)} · ${c.before.state === "proven" ? t("line.was-met") : t("line.was", { state: c.before.state })}`),
  );
  section(
    t("difference.changed"),
    diff.changed.map((c) => {
      const p = problemOf(c.after, namer, notes);
      return c.after.state === "proven" ? `- ${p.id} · ${p.what} · ${t("line.pieces", { pieces: p.place.pieces.join(", ") })} · ${t(c.after.provisional ? "line.still-met-thumb" : "line.still-met-source")}` : problemLine(p);
    }),
  );
  section(t("difference.closed"), diff.closed.map((c) => `- ${namer.obligation(c.after.id)} · ${kindWords(c.after.kind, EN)} · ${c.after.elementIds.map((id) => namer.piece(id)).join(", ")}`));
  section(
    t("difference.removed"),
    diff.removed.map((r) => `- ${namer.obligation(r.obligation.id)} · ${kindWords(r.obligation.kind, EN)} · ${t(r.wasOpen ? "line.was-not-met" : "line.was-met")} · ${feedbackWords.get(`difference.why.${r.code}`, undefined, EN) ?? r.code}`),
  );
  section(t("difference.unowned-added"), diff.unowned.added.map((u) => unownedLine(u, namer)));
  section(t("difference.unowned-removed"), diff.unowned.removed.map((u) => unownedLine(u, namer)));
  if (counts.openNow > counts.opened + counts.worsened) {
    lines.push("", t("difference.older", { n: counts.openNow - counts.opened - counts.worsened }));
  }
  return { text: lines.join("\n"), counts, opened, worsened };
}
