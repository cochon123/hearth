/**
 * The readiness scoreboard: the number that measures the mission, not the machinery. Given the ledgers of a set of houses it says how many houses are ready, how much of what they owe is
 * proven on a verified record, what the provisional rest on, what is not met and what waits for an answer (by kind), what stands between the closest houses and ready, and which three
 * things would close the most obligations.
 *
 * Pure: ledgers in, a plain object out (`scoreboard`), and the words for it (`renderScoreboard`, `scoreboardLine`). Houses are named by whatever label the caller gives them (the command gives
 * a content hash and never a name). Nothing here reads a house or a file.
 *
 * **Every number is the ledger's.** An obligation is in exactly one of five classes, as `summarise` counts them:
 *   proven        proven on a verified record that is not a US one (a Canadian clause that was read), measured, trusting nothing typed in
 *   proven-us     proven on a verified US record: a fact about a US code, which says nothing of Canadian compliance
 *   provisional   proven, but resting on a rule of thumb, an unverified record, a stand-in, no stated source, a typed-in fact, or on "the engine's check found nothing"
 *   needs-input   waiting for an answer the checker cannot work out
 *   failed        not met
 * A house is ready when `isReady` says so (nothing failed, nothing waiting, nothing provisional, nothing proven only on a US record, no kind left unchecked, no blocking finding unowned).
 */
import { formatNumber } from "@hearth/words";
import type { Ledger, Obligation, ObligationKind } from "./index";

export interface ScoredHouse {
  /** What the house is called in the report: a content hash, never a name. */
  label: string;
  ledger: Ledger;
}

export type Cause = "no-finding" | "stand-in" | "unverified-record" | "rule-of-thumb" | "no-source" | "typed-in-fact";

/** What a provisional proof rests on, in the order of how little it is worth: the first that applies. */
export const CAUSES: readonly { cause: Cause; text: string }[] = [
  { cause: "no-finding", text: 'no finding: nothing was measured, the engine\'s check found no problem' },
  { cause: "stand-in", text: "a stand-in: the numbers are another code's (a US stand-in) while the Canadian rule was not read" },
  { cause: "unverified-record", text: "an unverified record: a Canadian rule whose text was not read" },
  { cause: "rule-of-thumb", text: "a rule of thumb: a plain limit with no clause behind it" },
  { cause: "no-source", text: "no stated source: nothing says where the number came from" },
  { cause: "typed-in-fact", text: "a typed-in fact: a verified record, but leaning on something an author typed that the checker could not work out" },
];

const NO_FINDING = "check.no-finding";

/** Why a provisional obligation is provisional. Null for one that is not. */
export function causeOf(o: Obligation): Cause | null {
  if (o.state !== "proven" || !o.provisional) return null;
  if (o.trusts.includes(NO_FINDING)) return "no-finding";
  if (o.basis.standIn) return "stand-in";
  if (o.basis.kind === "unverified-code") return "unverified-record";
  if (o.basis.kind === "rule-of-thumb") return "rule-of-thumb";
  if (o.basis.kind === "unknown") return "no-source";
  return "typed-in-fact";
}

export type Class = "proven" | "proven-us" | "provisional" | "needs-input" | "failed";

export function classOf(o: Obligation): Class {
  if (o.state === "failed") return "failed";
  if (o.state === "needs-input") return "needs-input";
  if (o.provisional) return "provisional";
  return o.basis.jurisdiction === "us" ? "proven-us" : "proven";
}

/** A thing that would close obligations: what to do, and the key that says it is one thing. */
export interface Action {
  key: string;
  kind: "fix" | "answer" | "read-record" | "write-record" | "measure" | "write-check" | "canadian-record" | "own" | "owner-question";
  text: string;
}

/** What would close an obligation, or null if it is closed. */
export function actionFor(o: Obligation): Action | null {
  const c = classOf(o);
  if (c === "proven") return null;
  if (c === "failed") return { key: `fix:${o.kind}`, kind: "fix", text: `meet \`${o.kind}\` where it fails (a change to the house, or to the default that makes it)` };
  if (c === "needs-input") {
    const owner = o.missing.find((m) => m.what.startsWith("owner:"));
    if (owner) return { key: `owner:${o.kind}`, kind: "owner-question", text: `get \`${o.kind}\` answered by the person it is for (${String(o.detail.params.who ?? "a professional")})` };
    const rule = o.missing.find((m) => m.what.startsWith("rule:"));
    if (rule) return { key: `read:${rule.what.slice(5)}`, kind: "read-record", text: `read the text of rule record \`${rule.what.slice(5)}\` (a Canadian rule not read: today a miss against it is a question, not a failure)` };
    const what = o.missing[0]?.what ?? "unspecified";
    return { key: `answer:${what}`, kind: "answer", text: `get the answer \`${what}\` (an input the checker cannot work out)` };
  }
  if (c === "proven-us") return { key: `canada:${o.basis.record ?? o.kind}`, kind: "canadian-record", text: `give \`${o.basis.record ?? o.kind}\` a Canadian record (proven today on a US code)` };
  switch (causeOf(o)) {
    case "no-finding":
      return { key: `check:${o.kind}`, kind: "write-check", text: `measure \`${o.kind}\` (it rests on "the check found nothing")` };
    case "stand-in":
    case "unverified-record":
      return { key: `read:${o.basis.record ?? o.kind}`, kind: "read-record", text: `read the text of rule record \`${o.basis.record ?? o.kind}\` (provisional until then)` };
    case "rule-of-thumb":
    case "no-source":
      return { key: `record:${o.kind}`, kind: "write-record", text: `write a rule record for \`${o.kind}\` from the code (a plain limit stands in for it)` };
    default: {
      const t = o.trusts.find((x) => x !== NO_FINDING) ?? "unspecified";
      return { key: `measure:${t}`, kind: "measure", text: `measure \`${t}\` instead of trusting what was typed` };
    }
  }
}

export interface KindRow {
  kind: ObligationKind;
  failed: number;
  needsInput: number;
  total: number;
}

/** A house is a house, and not a test case for one rule, when it has this many rooms. */
export const MIN_ROOMS = 3;

export interface Blocker {
  /** `failed room.egress`, `provisional (a rule of thumb) structure.beam-size`, ... */
  what: string;
  n: number;
}

export interface Lever {
  action: Action;
  /** Obligations it would close. */
  closes: number;
  /** Houses it touches. */
  houses: number;
  /** Houses with nothing else open: closing this alone would leave them with nothing open (the not-checked kinds aside). */
  clearsAlone: number;
}

/** A kind of work, over all the things of its kind: what it would take to close everything that has the same sort of remedy. */
export interface Theme {
  kind: Action["kind"];
  text: string;
  closes: number;
  houses: number;
  /** How many separate things (rules, kinds, inputs) it is made of. */
  things: number;
  /** The biggest of them. */
  biggest: Lever[];
}

export const THEMES: Record<Action["kind"], string> = {
  "write-record": "Write rule records, from the code, where a plain limit or no stated source stands in for the rule",
  "write-check": "Measure what is proven only because the engine's check found nothing",
  "read-record": "Read the Canadian rules that stand in provisionally (the Canadian Electrical Code and others whose text was not read)",
  fix: "Meet what fails: a change to the house, or to the default that makes it",
  "owner-question": "Get the named questions answered by the people they are for (an electrician, an engineer, a truss maker, a heating designer, the town)",
  answer: "Get the inputs the checker cannot work out (site, soil, location, lintels, ventilation paths)",
  measure: "Measure what an author typed in, instead of trusting it",
  "canadian-record": "Give what is proven only on a US code a Canadian record",
  own: "Give each blocking finding an owner (an obligation that takes it)",
};

export interface HouseRow {
  label: string;
  obligations: number;
  proven: number;
  provenUs: number;
  provisional: number;
  needsInput: number;
  failed: number;
  /** Everything that is not a Canadian proof: failed, waiting, provisional, proven only on a US record, and a blocking finding with no owner. */
  open: number;
  unownedBlocking: number;
  ready: boolean;
  rooms: number;
}

export interface Scoreboard {
  houses: number;
  ready: number;
  /** Kinds D5 requires that no calculation exists for: named, and in every ledger. A house cannot be ready while any is left. */
  notChecked: { kinds: number; names: string[] };
  obligations: number;
  classes: Record<Class, number>;
  /** Provisional, by what it rests on (each provisional obligation counted once, under the first cause that applies). */
  causes: { cause: Cause; text: string; n: number }[];
  /** The typed-in facts provisional obligations lean on, counted wherever they appear (an obligation may lean on several). */
  trusted: { fact: string; n: number }[];
  /** Not met and waiting for input, by kind, most first. */
  kinds: KindRow[];
  /** What is missing, for the obligations that wait on input, most first. */
  missing: { what: string; n: number }[];
  /** The houses closest to ready, with what stands between each and ready. */
  closest: { house: HouseRow; blockers: Blocker[]; /** The distinct things that would close everything open in it. */ needs: Action[] }[];
  /** Houses left out of "closest": fewer than `MIN_ROOMS` rooms (the engine's fixtures are test cases for one rule each, and some houses are empty). */
  empty: number;
  levers: Lever[];
  /** The three levers that close the most, and what all three together would do. */
  top: { levers: Lever[]; closes: number; clearedHouses: number };
  /** The same, by kind of work, most first. */
  themes: Theme[];
  /** The three kinds of work that close the most, and how many houses would have nothing open if all three were done (the unchecked kinds aside). */
  topThemes: { themes: Theme[]; closes: number; clearedHouses: number };
  perHouse: HouseRow[];
  /** Houses with something built in them that have nothing open but the kinds not checked: the number that the unchecked kinds alone hold back. */
  onlyUnchecked: number;
}

const tally = <K extends string>(into: Map<K, number>, key: K, n = 1): void => void into.set(key, (into.get(key) ?? 0) + n);
const ranked = <K extends string>(m: Map<K, number>): { key: K; n: number }[] => [...m].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || (a.key < b.key ? -1 : 1));

/** How many obligations of a house are not yet closed, plus a blocking finding nobody owns. */
function rowOf(h: ScoredHouse): HouseRow {
  const s = h.ledger.summary;
  return {
    label: h.label,
    obligations: s.total,
    proven: s.proven,
    provenUs: s.provenUs,
    provisional: s.provisional,
    needsInput: s.needsInput,
    failed: s.failed,
    open: s.failed + s.needsInput + s.provisional + s.provenUs + s.unownedBlocking,
    unownedBlocking: s.unownedBlocking,
    ready: h.ledger.ready,
    rooms: h.ledger.facts.counts.rooms,
  };
}

function blockersOf(l: Ledger): Blocker[] {
  const by = new Map<string, number>();
  for (const o of l.obligations) {
    const c = classOf(o);
    if (c === "proven") continue;
    const what = c === "provisional" ? `provisional (${CAUSES.find((x) => x.cause === causeOf(o))!.text.split(":")[0]}) ${o.kind}` : c === "proven-us" ? `proven only on a US record, ${o.kind}` : `${c === "needs-input" ? "needs input" : "not met"}, ${o.kind}`;
    tally(by, what);
  }
  const blocking = new Map<string, number>();
  for (const u of l.unowned) if (u.blocking) tally(blocking, `blocking finding with no owner: ${u.code}`);
  return [...ranked(by), ...ranked(blocking)].map(({ key, n }) => ({ what: key, n }));
}

export function scoreboard(houses: readonly ScoredHouse[], options: { closest?: number } = {}): Scoreboard {
  const classes: Record<Class, number> = { proven: 0, "proven-us": 0, provisional: 0, "needs-input": 0, failed: 0 };
  const causes = new Map<Cause, number>();
  const trusted = new Map<string, number>();
  const kinds = new Map<ObligationKind, KindRow>();
  const missing = new Map<string, number>();
  const leverOf = new Map<string, { action: Action; closes: number; houses: Set<string> }>();
  const perHouse = houses.map(rowOf);
  const openLevers = new Map<string, Set<string>>();
  const openKinds = new Map<string, Set<Action["kind"]>>();
  const actionOf = new Map<string, Action>();
  let total = 0;
  for (const h of houses) {
    const keys = new Set<string>();
    for (const o of h.ledger.obligations) {
      total++;
      const c = classOf(o);
      classes[c]++;
      if (c === "provisional") {
        tally(causes, causeOf(o)!);
        for (const t of o.trusts) tally(trusted, t);
      }
      if (c === "failed" || c === "needs-input") {
        const row = kinds.get(o.kind) ?? { kind: o.kind, failed: 0, needsInput: 0, total: 0 };
        if (c === "failed") row.failed++;
        else {
          row.needsInput++;
          for (const m of o.missing) tally(missing, m.what);
        }
        row.total++;
        kinds.set(o.kind, row);
      }
      const a = actionFor(o);
      if (a) {
        const l = leverOf.get(a.key) ?? { action: a, closes: 0, houses: new Set<string>() };
        l.closes++;
        l.houses.add(h.label);
        leverOf.set(a.key, l);
        keys.add(a.key);
        actionOf.set(a.key, a);
      }
    }
    for (const u of h.ledger.unowned) if (u.blocking) {
      const key = `own:${u.code}`;
      const l = leverOf.get(key) ?? { action: { key, kind: "own", text: `give the blocking finding \`${u.code}\` an owner (an obligation that takes it)` }, closes: 0, houses: new Set<string>() };
      l.closes++;
      l.houses.add(h.label);
      leverOf.set(key, l);
      keys.add(key);
      actionOf.set(key, l.action);
    }
    openLevers.set(h.label, keys);
    openKinds.set(h.label, new Set([...keys].map((k) => actionOf.get(k)!.kind)));
  }
  const levers: Lever[] = [...leverOf.values()].map((l) => ({
    action: l.action,
    closes: l.closes,
    houses: l.houses.size,
    clearsAlone: [...l.houses].filter((h) => [...openLevers.get(h)!].every((k) => k === l.action.key)).length,
  })).sort((a, b) => b.closes - a.closes || (a.action.key < b.action.key ? -1 : 1));
  const top = levers.slice(0, 3);
  const themes: Theme[] = (Object.keys(THEMES) as Action["kind"][]).map((kind) => {
    const mine = levers.filter((l) => l.action.kind === kind);
    const houseSet = new Set<string>();
    for (const [label, ks] of openKinds) if (ks.has(kind)) houseSet.add(label);
    return { kind, text: THEMES[kind], closes: mine.reduce((n, l) => n + l.closes, 0), houses: houseSet.size, things: mine.length, biggest: mine.slice(0, 3) };
  }).filter((x) => x.closes > 0).sort((a, b) => b.closes - a.closes || (a.kind < b.kind ? -1 : 1));
  const topThemes = themes.slice(0, 3);
  const themeKinds = new Set(topThemes.map((x) => x.kind));
  const topKeys = new Set(top.map((l) => l.action.key));
  const notChecked = houses[0]?.ledger.notChecked ?? [];
  // the closest houses: the fewest obligations still open, among houses with something built in them
  const built = perHouse.filter((r) => r.rooms >= MIN_ROOMS);
  const closest = [...built].sort((a, b) => a.open - b.open || b.proven / (b.obligations || 1) - a.proven / (a.obligations || 1) || (a.label < b.label ? -1 : 1)).slice(0, options.closest ?? 5);
  const byLabel = new Map(houses.map((h) => [h.label, h]));
  return {
    houses: houses.length,
    ready: perHouse.filter((r) => r.ready).length,
    notChecked: { kinds: notChecked.length, names: notChecked.map((n) => n.kind) },
    obligations: total,
    classes,
    causes: CAUSES.map(({ cause, text }) => ({ cause, text, n: causes.get(cause) ?? 0 })).sort((a, b) => b.n - a.n),
    trusted: ranked(trusted).map(({ key, n }) => ({ fact: key, n })),
    kinds: [...kinds.values()].sort((a, b) => b.total - a.total || (a.kind < b.kind ? -1 : 1)),
    missing: ranked(missing).map(({ key, n }) => ({ what: key, n })),
    closest: closest.map((r) => ({ house: r, blockers: blockersOf(byLabel.get(r.label)!.ledger), needs: [...openLevers.get(r.label)!].map((k) => actionOf.get(k)!).sort((a, b) => (levers.find((l) => l.action.key === b.key)?.closes ?? 0) - (levers.find((l) => l.action.key === a.key)?.closes ?? 0)) })),
    empty: perHouse.length - built.length,
    levers,
    top: { levers: top, closes: top.reduce((n, l) => n + l.closes, 0), clearedHouses: perHouse.filter((r) => { const k = openLevers.get(r.label)!; return r.rooms >= MIN_ROOMS && k.size > 0 && [...k].every((x) => topKeys.has(x)); }).length },
    themes,
    topThemes: { themes: topThemes, closes: topThemes.reduce((n, x) => n + x.closes, 0), clearedHouses: perHouse.filter((r) => { const k = openKinds.get(r.label)!; return r.rooms >= MIN_ROOMS && k.size > 0 && [...k].every((x) => themeKinds.has(x)); }).length },
    perHouse,
    onlyUnchecked: perHouse.filter((r) => r.rooms >= MIN_ROOMS && r.open === 0 && !r.ready).length,
  };
}

// ---- words ----------------------------------------------------------------------------------------------------------------------------------

const pct = (n: number, of: number): string => (of === 0 ? "0%" : `${((100 * n) / of).toFixed(of >= 1000 ? 1 : 0)}%`);
// a report for the people who build Hearth, in English
const num = (n: number): string => formatNumber(n, { lang: "en" });

/** The mission number as flat numbers, for a report's JSON and for comparing two runs: houses ready and the shares of what is owed. */
export function missionOf(s: Scoreboard): Record<string, number> {
  const c = s.classes;
  const share = (n: number) => (s.obligations === 0 ? 0 : Math.round((10000 * n) / s.obligations) / 10000);
  return {
    houses: s.houses,
    housesReady: s.ready,
    obligations: s.obligations,
    provenOnVerifiedRecord: c.proven + c["proven-us"],
    provenOnCanadianRecord: c.proven,
    provisional: c.provisional,
    needsInput: c["needs-input"],
    notMet: c.failed,
    shareProvenOnVerifiedRecord: share(c.proven + c["proven-us"]),
    shareProvisional: share(c.provisional),
    shareNeedsInput: share(c["needs-input"]),
    shareNotMet: share(c.failed),
    kindsNotChecked: s.notChecked.kinds,
    housesBlockedOnlyByUnchecked: s.onlyUnchecked,
  };
}

/** The one line a report carries so that every step shows whether it moved the mission number. */
export function scoreboardLine(s: Scoreboard): string {
  const c = s.classes;
  const top = s.causes[0];
  return `Mission: houses ready ${s.ready} of ${s.houses} · proven on a verified record ${num(c.proven + c["proven-us"])} of ${num(s.obligations)} obligations (${pct(c.proven + c["proven-us"], s.obligations)}; Canadian ${pct(c.proven, s.obligations)}) · provisional ${pct(c.provisional, s.obligations)}${top && top.n > 0 ? `, mostly ${top.text.split(":")[0]}` : ""} · needs input ${pct(c["needs-input"], s.obligations)} · not met ${pct(c.failed, s.obligations)} · ${s.notChecked.kinds} kinds not checked · blocked only by the unchecked kinds ${s.onlyUnchecked}`;
}

export function renderScoreboard(s: Scoreboard, options: { markdown?: boolean; kinds?: number } = {}): string {
  const md = options.markdown ?? false;
  const out: string[] = [];
  const h = (t: string) => out.push(md ? `\n## ${t}\n` : `\n${t}\n${"-".repeat(t.length)}`);
  const c = s.classes;
  const t = s.obligations;
  out.push(md ? "# Readiness scoreboard" : "READINESS SCOREBOARD");
  out.push("");
  out.push(`**Houses ready: ${s.ready} of ${s.houses}.**`.replace(/\*\*/g, md ? "**" : ""));
  out.push("");
  out.push(`${num(t)} obligations over ${s.houses} houses. A house is ready only when nothing failed, nothing waits for an answer, nothing is provisional, nothing is proven only on a US record, no blocking finding is unowned, and no kind is left unchecked: ${s.notChecked.kinds} kinds are not checked in any ledger, so none can be ready until they are written.`);
  h("Proven on a verified record");
  const verified = c.proven + c["proven-us"];
  out.push(`${num(verified)} of ${num(t)} obligations (${pct(verified, t)}): ${num(c.proven)} on a Canadian record that was read (${pct(c.proven, t)}), ${num(c["proven-us"])} on a verified US record (${pct(c["proven-us"], t)}), which says nothing of Canadian compliance.`);
  h("Where the rest stands");
  const rows: [string, number][] = [["Provisional (proven, resting on something less)", c.provisional], ["Needs input", c["needs-input"]], ["Not met", c.failed]];
  out.push(md ? "| | Obligations | Share |\n|---|---:|---:|" : "");
  for (const [name, n] of rows) out.push(md ? `| ${name} | ${num(n)} | ${pct(n, t)} |` : `${name.padEnd(48)} ${num(n).padStart(8)}  ${pct(n, t).padStart(6)}`);
  h("Provisional, by what it trusts");
  out.push(`${num(c.provisional)} obligations. Each is counted once, under the first cause that applies; the order is from the least worth to the most.`);
  out.push("");
  out.push(md ? "| What it rests on | Obligations | Share of provisional |\n|---|---:|---:|" : "");
  for (const x of s.causes) out.push(md ? `| ${x.text} | ${num(x.n)} | ${pct(x.n, c.provisional)} |` : `${String(x.n).padStart(8)}  ${pct(x.n, c.provisional).padStart(5)}  ${x.text}`);
  const dom = s.causes[0];
  if (dom && dom.n > 0) out.push(`\nThe dominant cause is **${dom.text.split(":")[0]}** (${pct(dom.n, c.provisional)} of the provisional).`.replace(/\*\*/g, md ? "**" : ""));
  if (s.trusted.length) out.push(`\nTyped-in facts the provisional proofs lean on (an obligation may lean on several): ${s.trusted.slice(0, 8).map((x) => `\`${x.fact}\` ${num(x.n)}`).join(", ")}.`);
  h(`Not met and needs input, by kind (top ${Math.min(options.kinds ?? 15, s.kinds.length)} of ${s.kinds.length} kinds)`);
  out.push(md ? "| Kind | Not met | Needs input | Total |\n|---|---:|---:|---:|" : "");
  for (const k of s.kinds.slice(0, options.kinds ?? 15)) out.push(md ? `| \`${k.kind}\` | ${num(k.failed)} | ${num(k.needsInput)} | ${num(k.total)} |` : `${k.kind.padEnd(36)} ${String(k.failed).padStart(7)} ${String(k.needsInput).padStart(7)} ${String(k.total).padStart(7)}`);
  if (s.missing.length) out.push(`\nWhat the waiting obligations are missing (most first): ${s.missing.slice(0, 8).map((x) => `\`${x.what}\` ${num(x.n)}`).join(", ")}.`);
  h(`The ${s.closest.length} houses closest to ready`);
  out.push(`By the fewest obligations still open (failed, waiting, provisional, proven only on a US record, or a blocking finding with no owner)${s.empty ? `; ${s.empty} with fewer than ${MIN_ROOMS} rooms are left out (test cases for one rule, or empty)` : ""}. Every house also has the ${s.notChecked.kinds} unchecked kinds between it and ready.`);
  for (const { house: r, blockers, needs } of s.closest) {
    out.push("");
    out.push(`${md ? "**" : ""}${r.label}${md ? "**" : ""}: ${num(r.obligations)} obligations, ${num(r.proven + r.provenUs)} proven on a verified record, ${num(r.open)} open${r.ready ? ", READY" : ""}`);
    for (const b of blockers.slice(0, 8)) out.push(`${md ? "- " : "  "}${num(b.n)} × ${b.what}`);
    if (blockers.length > 8) out.push(`${md ? "- " : "  "}and ${blockers.length - 8} more kinds of open obligation`);
    out.push(`${md ? "- " : "  "}${needs.length} distinct things would close all of it${needs.length <= 4 ? `: ${needs.map((a) => a.text.split(" (")[0]).join("; ")}` : ""}`);
  }
  h("What would move the number");
  const open = t - c.proven;
  out.push(`"Closing" an obligation here means it stops being provisional, waiting or unowned and is decided on a verified record. It may then turn out met or not met. A house is also held back by the ${s.notChecked.kinds} unchecked kinds, which come first.`);
  out.push("");
  out.push(`${md ? "**" : ""}Gate: write the ${s.notChecked.kinds} unchecked kinds${md ? "**" : ""} (${s.notChecked.names.slice(0, 8).join(", ")}${s.notChecked.kinds > 8 ? ", ..." : ""}). They close no obligation today, because they are not obligations yet; each is a debt D5 requires that no check exists for, and every ledger carries them as "not checked".`);
  out.push("");
  out.push(`${md ? "**" : ""}The three kinds of work that would close the most${md ? "**" : ""} (${num(s.topThemes.closes)} obligations, ${pct(s.topThemes.closes, open)} of what is not yet a Canadian proof; after all three, ${s.topThemes.clearedHouses} of ${s.houses} houses would have nothing else open, the unchecked kinds aside):`);
  out.push("");
  s.topThemes.themes.forEach((x, i) => {
    out.push(`${i + 1}. ${md ? "**" : ""}${x.text}.${md ? "**" : ""} Closes ${num(x.closes)} obligations (${pct(x.closes, open)}) in ${x.houses} houses, over ${x.things} separate things; the biggest: ${x.biggest.map((l) => `${l.action.text.replace(/ \(.*$/, "")} (${num(l.closes)})`).join("; ")}.`);
  });
  out.push("");
  out.push(md ? "All kinds of work, by obligations closed:\n\n| Kind of work | Closes | Houses | Things |\n|---|---:|---:|---:|" : "All kinds of work:");
  for (const x of s.themes) out.push(md ? `| ${x.text} | ${num(x.closes)} | ${x.houses} | ${x.things} |` : `${num(x.closes).padStart(9)} in ${String(x.houses).padStart(3)} houses, ${String(x.things).padStart(3)} things  ${x.text}`);
  out.push("");
  out.push(md ? "The single biggest things:\n\n| # | To do | Closes | Houses |\n|---:|---|---:|---:|" : "The single biggest things:");
  s.levers.slice(0, 10).forEach((l, i) => out.push(md ? `| ${i + 1} | ${l.action.text} | ${num(l.closes)} | ${l.houses} |` : `${String(i + 1).padStart(2)}. ${num(l.closes).padStart(7)} in ${String(l.houses).padStart(3)} houses  ${l.action.text}`));
  return out.join("\n");
}
