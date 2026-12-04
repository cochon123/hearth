/**
 * The readiness ledger in words: what `hearth ledger` prints, and the words the AI's feedback shares with it. The ledger speaks in codes and values (`@hearth/rules`); every word here comes from the
 * `ledger` table, and this file keeps only the layout of the lines (indents, padding, lists).
 */
import type { Basis, Category, Ledger, LedgerDiff, NotChecked, Obligation, ObligationKind, Retired, Unit, UnownedFinding } from "@hearth/rules";
import table from "./compiled/en/ledger";
import { domain } from "./runtime";
import type { Language } from "./types";

export const ledgerWords = domain("ledger", table);
const t = ledgerWords.t;

let clauseOf: (recordId: string) => string | undefined = () => undefined;

/** How a rule record's clause is found by its id, for a requirement whose Canadian rule has not been read. The rules provide it (`@hearth/rules` records); the words cannot import them. */
export function provideRuleClauses(read: (recordId: string) => string | undefined): void {
  clauseOf = read;
}

export function kindWords(kind: ObligationKind, lang?: Language): string {
  return t(`kind.${kind}`, undefined, lang);
}

/** Every requirement kind, in the order the ledger lists them. */
export function ledgerKinds(): ObligationKind[] {
  return ledgerWords.codes().filter((c) => c.startsWith("kind.")).map((c) => c.slice("kind.".length) as ObligationKind);
}

export function categoryWords(category: Category): string {
  return t(`category.${category}`);
}

/** A value and its unit as a person reads it: `2400 mm`, `35%`, `yes`. */
export function valueWords(value: number | string | null, unit: Unit | null): string {
  if (value === null) return t("value.not-measured");
  if (unit === "yes-no") return value === 1 ? t("value.yes") : t("value.no");
  const u = unit ? (ledgerWords.get(`unit.${unit}`) ?? "") : "";
  return `${value}${u ? (u.startsWith("%") || u.startsWith("°") ? u : ` ${u}`) : ""}`;
}

/** A number taken from a stand-in is always labelled as one. */
function standInNote(o: Obligation): string {
  return o.basis.standIn ? ` (${o.basis.standIn})` : "";
}

function missingWords(what: string): string {
  if (what.startsWith("rule:")) {
    const clause = clauseOf(what.slice("rule:".length));
    return clause !== undefined ? t("missing.rule-not-read", { clause }) : t("missing.rule-unknown");
  }
  return ledgerWords.get(`missing.${what}`) ?? what;
}

export function basisWords(basis: Basis, lang?: Language): string {
  const source = String(basis.source);
  if (basis.kind === "code") return t(basis.jurisdiction === "us" ? "basis.us" : basis.jurisdiction === "alberta" ? "basis.alberta" : "basis.canada", { source }, lang);
  if (basis.kind === "unverified-code") return basis.standIn ? t("basis.unverified-stand-in", { source, standIn: basis.standIn }, lang) : t("basis.unverified", { source }, lang);
  return t(basis.kind === "rule-of-thumb" ? "basis.rule-of-thumb" : "basis.unknown", undefined, lang);
}

/** What would satisfy a failed requirement, in words. The numbers come from the data; a fix the table has no words for is said by its code. */
export function satisfyWords(o: Pick<Obligation, "satisfy">, lang?: Language): string {
  const s = o.satisfy;
  if (!s) return "";
  if (s.code === "clear-finding") return t("satisfy.clear-finding", undefined, lang);
  const params = Object.entries(s.params).map(([k, v]) => `${k.replace(/([A-Z])/g, " $1").toLowerCase()} ${v}`);
  return `${s.code.replace(/-/g, " ")}${params.length ? ` (${params.join(", ")})` : ""}`;
}

function where(ids: readonly string[]): string {
  return ids.length > 0 ? t("obligation.where", { ids: ids.slice(0, 3).join(", "), more: ids.length > 3 ? "yes" : "no" }) : "";
}

/** One requirement as one line, then the details that matter. */
export function describeObligation(o: Obligation): string[] {
  const what = kindWords(o.kind);
  const at = where(o.elementIds);
  const lines: string[] = [];
  if (o.state === "failed") {
    lines.push(t("obligation.failed", { what, where: at }));
    if (o.kind === "house.element-kept") lines.push(`  ${leftOutWords(o)}`);
    else if (o.detail.code === "support-does-not-reach-beam") {
      const { end, gapMm } = o.detail.params;
      lines.push(`  ${t("obligation.support-gap", { end: String(end), gap: valueWords(Number(gapMm), "mm") })}`);
    } else if (o.measured !== null || o.required !== null) {
      const test = o.test ? (ledgerWords.get(`test.${o.test}`) ?? "") : "";
      lines.push(`  ${t("obligation.measured", { measured: valueWords(o.measured, o.unit), standIn: o.basis.standIn ? "yes" : "no", test, required: valueWords(o.required, o.unit), note: standInNote(o) })}`.replace(/  +/g, " ").replace(/^ it/, "  it"));
    }
    if (o.satisfy) lines.push(`  ${t("obligation.to-fix", { fix: satisfyWords(o) })}`);
  } else if (o.state === "needs-input") {
    lines.push(t("obligation.needs-input", { what, where: at }));
    if (o.detail.code === "stand-in-missed" && o.measured !== null && o.required !== null) {
      lines.push(`  ${t("obligation.stand-in-missed", { measured: valueWords(o.measured, o.unit), required: valueWords(o.required, o.unit), standIn: standInNote(o) })}`);
    }
    const missing = o.missing.map((m) => missingWords(m.what)).filter((v, i, a) => a.indexOf(v) === i);
    lines.push(`  ${t("obligation.not-known", { missing: missing.join("; ") })}`);
  } else {
    lines.push(t(o.provisional ? "obligation.provisional" : o.basis.jurisdiction === "us" ? "obligation.proven-us" : "obligation.proven", { what, where: at }));
    if (o.measured !== null && o.required !== null) {
      lines.push(`  ${t("obligation.proven-value", { measured: valueWords(o.measured, o.unit), standIn: o.basis.standIn ? "yes" : "no", required: valueWords(o.required, o.unit), note: standInNote(o) })}`);
    }
  }
  lines.push(`  ${t("obligation.basis", { basis: basisWords(o.basis) })}`);
  for (const trust of o.trusts) lines.push(`  ${t("obligation.leans-on", { trust: ledgerWords.get(`trust.${trust}`) ?? trust })}`);
  return lines;
}

export function describeNotChecked(n: NotChecked): string {
  return t("not-checked", { kind: kindWords(n.kind), why: t(`why.${n.why}`) });
}

export function describeUnowned(u: UnownedFinding): string {
  return `${t(u.blocking ? "unowned.problem" : "unowned.note", { code: u.code })}${u.elementIds.length ? ` (${u.elementIds.slice(0, 3).join(", ")})` : ""}`;
}

function pad(n: number, width = 5): string {
  return String(n).padStart(width);
}

function counts(c: { proven: number; us: number; provisional: number; failed: number; needsInput: number }): string {
  return t("summary.counts", { proven: c.proven, us: c.us, provisional: c.provisional, failed: c.failed, needsInput: c.needsInput });
}

export function describeLedger(ledger: Ledger, opts: { list?: boolean } = {}): string[] {
  const s = ledger.summary;
  const out: string[] = [];
  out.push(ledger.ready ? t("summary.ready") : t("summary.not-ready"));
  out.push("");
  out.push(t("summary.owes", { total: s.total }));
  out.push(`${pad(s.proven)}  ${t("summary.proven")}`);
  out.push(`${pad(s.provenUs)}  ${t("summary.proven-us")}`);
  out.push(`${pad(s.provisional)}  ${t("summary.provisional")}`);
  out.push(`${pad(s.failed)}  ${t("summary.failed")}`);
  out.push(`${pad(s.needsInput)}  ${t("summary.needs-input")}`);
  out.push(`${pad(s.notChecked)}  ${t("summary.not-checked")}`);
  out.push(`${pad(s.unownedBlocking)}  ${t("summary.unowned")}`);
  out.push("");
  out.push(t("summary.by-theme"));
  for (const [cat, c] of Object.entries(s.byCategory)) out.push(`  ${categoryWords(cat as Category).padEnd(11)} ${counts(c)}`);
  out.push("");
  out.push(t("summary.by-kind"));
  for (const kind of ledgerKinds()) {
    const c = s.byKind[kind];
    if (!c) continue;
    out.push(`  ${kindWords(kind).padEnd(64)} ${counts(c)}`);
  }
  if (opts.list !== false) {
    const open = ledger.obligations.filter((o) => o.state !== "proven");
    if (open.length > 0) {
      out.push("");
      out.push(t("summary.open"));
      for (const o of open) for (const line of describeObligation(o)) out.push(line);
    }
    if (ledger.unowned.length > 0) {
      out.push("");
      out.push(t("summary.unowned-list"));
      for (const u of ledger.unowned) out.push(`  ${describeUnowned(u)}`);
    }
  }
  if (ledger.notChecked.length > 0) {
    out.push("");
    out.push(t("summary.not-checked-list"));
    for (const n of ledger.notChecked) out.push(`  ${describeNotChecked(n)}`);
  }
  return out;
}

function describeRetired(r: Retired): string {
  const o = r.obligation;
  const what = `${kindWords(o.kind)} (${o.elementIds.slice(0, 2).join(", ") || o.id})`;
  let why = t(`retired.${r.code}`);
  if (r.code === "no-longer-owed-by-type" && r.from && r.to) why += t("retired.type-change", { from: r.from, to: r.to });
  if (r.code === "owner-removed" && r.newlyNeeded.length > 0) why += t("retired.newly-needed", { ids: r.newlyNeeded.slice(0, 3).join(", ") });
  if (r.code === "duty-moved") why += ` (${r.movedTo.slice(0, 2).join(", ")})`;
  return `  ${what}: ${why}${r.wasOpen ? t("retired.was-open") : ""}`;
}

export function describeDiff(diff: LedgerDiff): string[] {
  const out: string[] = [];
  const dropped = diff.droppedWithoutProof.length;
  out.push(
    t("diff.counts", { closed: diff.closed.length, opened: diff.opened.length }) +
      (diff.worsened.length ? t("diff.worsened", { n: diff.worsened.length }) : "") +
      (diff.changed.length ? t("diff.changed", { n: diff.changed.length }) : "") +
      (diff.added.length ? t("diff.added", { n: diff.added.length }) : "") +
      (diff.removed.length ? t("diff.removed", { n: diff.removed.length - dropped }) : "") +
      (dropped ? t("diff.dropped", { n: dropped }) : ""),
  );
  out.push(t("diff.unchanged", { n: diff.unchanged }));
  out.push(t("diff.ready", { before: diff.readyBefore ? "yes" : "no", after: diff.readyAfter ? "yes" : "no", held: diff.readyAfterLedger && !diff.readyAfter ? "yes" : "no" }));
  const more = (n: number) => `  ${t("diff.and-more", { n })}`;
  const list = (title: string, items: Obligation[]) => {
    if (items.length === 0) return;
    out.push("", title);
    for (const o of items.slice(0, 40)) out.push(`  ${kindWords(o.kind)} (${o.elementIds.slice(0, 2).join(", ") || o.id})`);
    if (items.length > 40) out.push(more(items.length - 40));
  };
  const listRetired = (title: string, items: Retired[]) => {
    if (items.length === 0) return;
    out.push("", title);
    for (const r of items.slice(0, 40)) out.push(describeRetired(r));
    if (items.length > 40) out.push(more(items.length - 40));
  };
  list(t("diff.closed"), diff.closed.map((c) => c.after));
  list(t("diff.opened"), diff.opened);
  list(t("diff.got-worse"), diff.worsened.map((c) => c.after));
  list(t("diff.changed-list"), diff.changed.map((c) => c.after));
  list(t("diff.new-and-met"), diff.added);
  listRetired(t("diff.dropped-list"), diff.droppedWithoutProof);
  listRetired(t("diff.removed-list"), diff.removed.filter((r) => r.code !== "dropped-without-proof"));
  if (diff.unowned.added.length) out.push("", t("diff.unowned-added"), ...diff.unowned.added.map((u) => `  ${describeUnowned(u)}`));
  if (diff.unowned.removed.length) out.push("", t("diff.unowned-removed"), ...diff.unowned.removed.map((u) => `  ${describeUnowned(u)}`));
  return out;
}

const capitalised = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

/**
 * One loss of the importer said in plain words: what was held back, and why. The importer's own words stand where they are plain sentences (it gives some reasons as a code, which is put in words
 * here).
 */
export function lossWords(code: string, why: string, lang?: Language): string {
  const entry = `loss.entry.${code}`;
  if (!ledgerWords.has(`${entry}.what`)) return t("loss.unknown", undefined, lang);
  const describe = ledgerWords.get(`${entry}.describe`, { why: capitalised(why) }, lang);
  if (describe !== undefined) return describe;
  const sentence = ledgerWords.get(`${entry}.sentence`, undefined, lang);
  if (sentence !== undefined) return sentence;
  const because = ledgerWords.get(`${entry}.because`, undefined, lang);
  // only a door or window held back has reasons given as codes
  const coded = code === "opening.dropped" ? ledgerWords.get(`loss.opening-why.${why}`, undefined, lang) : undefined;
  const reason = coded ?? (code === "opening.dropped" && why && !/^[a-z]+\.[a-z-]+$/.test(why) ? why : because) ?? "";
  return t("loss.left-out", { what: capitalised(ledgerWords.get(`${entry}.what`, undefined, lang)!), reason }, lang);
}

/** What a `house.element-kept` obligation says, in plain words: the loss it names, and how many more the same piece has. */
export function leftOutWords(o: Pick<Obligation, "detail">, lang?: Language): string {
  const { loss, why, also, lossEvidence } = o.detail.params;
  if (typeof lossEvidence === "string") {
    return (JSON.parse(lossEvidence) as [string, string][]).map(([code, detail]) => lossWords(code, detail, lang)).join(" ");
  }
  const more = typeof also === "number" && also > 0 ? ` ${t("loss.also", { also }, lang)}` : "";
  return `${lossWords(String(loss), String(why ?? ""), lang)}${more}`;
}

/** Why a change the importer makes is harmless, by its code; undefined for a code that is not harmless. */
export function harmlessLossWords(code: string): string | undefined {
  return ledgerWords.get(`loss.harmless.${code}`);
}
