/**
 * Step 6, slice S2 (docs/rebuild/step6-layouts.md, 2.3): the English that moved into `packages/words` says exactly what it said where it was written before.
 *
 * Frozen in `__golden__/words.json`, from the code as it was before the move (the method of #199: a count and a hash of every line, for each real house):
 * - `houses`: on each of the 15 real houses (`sample:sample` and `sample:default` make their cables' ids at random and are out), three sections apart, so a change says which one moved:
 *   - `findings`: every finding's code, title, suggestion and fix label, and every group of findings the plan check shows (title, suggestion, fix label);
 *   - `ledger`: what the command line says of the house (`hearth ledger`), every requirement in its words (met ones too), and the difference from the house before it in the list (`--since`);
 *   - `feedback`: what the AI hears back: every open problem's line, and the difference from the house before it, with and without the pieces it added.
 * - `tables`: every entry of the tables that moved, said through the functions that say them (finding titles one and many, suggestions, fix labels; requirement kinds, themes, units, what is
 *   missing, what a result leans on, why a requirement is no longer owed; every loss the importer reports; the catalogues' display labels; the undo button's words; the views' names). Their inputs
 *   are frozen in the golden too (`inputs`), read from the sources before the move, so the test needs nothing of where the tables lived.
 *
 * A golden that is missing fails. To write it again from the code at hand (it should never be needed): `HEARTH_WRITE_GOLDEN=1`. `HEARTH_GOLDEN_DUMP=<dir>` writes every section's text there, to
 * see what changed.
 */
import "@hearth/checks";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { realHouses } from "@hearth/compiler/testing";
import { addedSince, analyse, namerFor, problemLine, problemOf, describeDifference } from "../../packages/language/src/feedback";
import { ALL_KINDS, buildContext, buildLedger, diffLedgers, LOSSES, type Ledger, type LedgerDiff, type Obligation, type Retired, type Unit } from "@hearth/rules";
import { catalogueItemLabel, catalogueLabel, type CatalogueGroup, type CatalogueItem } from "@hearth/words/catalogue";
import { basisWords, categoryWords, describeDiff, describeLedger, describeNotChecked, describeObligation, describeUnowned, kindWords, leftOutWords, ledgerWords, lossWords } from "@hearth/words/ledger";
import { DIAGNOSTIC_CODES } from "@/core/validation/catalog";
import { groupIssues } from "@/core/validation/group";
import { groupedSuggestion, groupedTitle, normalizeIssue } from "@/core/validation/issue";
import type { HouseModel } from "@/core/model/types";
import { plainCommandLabel } from "@/editor/command-labels";
import { VIEW_MODE_LABEL, VIEW_MODES } from "@/editor/view-mode";

const GOLDEN = new URL("./__golden__/words.json", import.meta.url).pathname;
const AT_RANDOM = new Set(["sample:sample", "sample:default"]);
const UNITS: Unit[] = ["mm", "mm2", "m2", "m3", "percent", "ratio", "count", "fixture-units", "va", "amp", "awg", "cfm", "lps", "watt", "degree", "u-value", "yes-no"];
const LABEL_TABLES = ["DEVICE_DISPLAY_LABELS", "PANEL_DISPLAY_LABEL", "CABLE_DISPLAY_LABEL", "REGISTER_DISPLAY_LABELS", "DUCT_DISPLAY_LABELS", "EQUIPMENT_DISPLAY_LABELS", "THERMOSTAT_DISPLAY_LABEL", "FIXTURE_DISPLAY_LABELS", "STACK_DISPLAY_LABEL", "RUN_TYPE_DISPLAY_LABELS"] as const;

interface Inputs {
  codes: string[];
  missing: string[];
  trusts: string[];
  openingWhy: string[];
  losses: string[];
  commands: string[];
  labels: [table: string, key: string | null][];
}

/** Where each catalogue table of the time before the move is now: a group of the `catalogue` table, or one item of it. */
const LABEL_GROUPS: Record<(typeof LABEL_TABLES)[number], CatalogueGroup | CatalogueItem> = {
  DEVICE_DISPLAY_LABELS: "electrical.device",
  PANEL_DISPLAY_LABEL: "electrical.panel",
  CABLE_DISPLAY_LABEL: "electrical.cable",
  REGISTER_DISPLAY_LABELS: "hvac.register",
  DUCT_DISPLAY_LABELS: "hvac.duct",
  EQUIPMENT_DISPLAY_LABELS: "hvac.equipment",
  THERMOSTAT_DISPLAY_LABEL: "hvac.thermostat",
  FIXTURE_DISPLAY_LABELS: "plumbing.fixture",
  STACK_DISPLAY_LABEL: "plumbing.stack",
  RUN_TYPE_DISPLAY_LABELS: "plumbing.run",
};

/** The inputs, read from the tables (only when the golden is written and has none yet; the golden was first written from the sources as they were before the move). */
function inputsFromTables(): Inputs {
  const keys = (prefix: string) => ledgerWords.codes().filter((c) => c.startsWith(prefix)).map((c) => c.slice(prefix.length));
  return {
    codes: [...DIAGNOSTIC_CODES],
    missing: keys("missing.").filter((k) => k !== "rule-not-read" && k !== "rule-unknown"),
    trusts: keys("trust."),
    openingWhy: keys("loss.opening-why."),
    losses: Object.keys(LOSSES),
    commands: ["architecture.addWall"],
    labels: LABEL_TABLES.map((table) => [table, null]),
  };
}

/**
 * The readers: where each word is said now. The one place to change when the words move (the move must leave every line the same).
 */
const read = {
  catalogueLabel(table: string, key: string | null): string {
    const group = LABEL_GROUPS[table as (typeof LABEL_TABLES)[number]];
    return key === null ? catalogueItemLabel(group as CatalogueItem) : (catalogueLabel(group as CatalogueGroup, key) ?? "(none)");
  },
  commandLabel: (type: string) => plainCommandLabel([{ type } as never]),
  viewLabel: (mode: (typeof VIEW_MODES)[number]) => VIEW_MODE_LABEL[mode],
  kindWords,
  categoryWords,
  basisWords,
  describeObligation,
  describeNotChecked,
  describeUnowned,
  describeLedger,
  describeDiff,
  leftOutWords,
  lossWords,
};

function obligation(over: Partial<Obligation>): Obligation {
  return {
    id: "golden:el:w1",
    kind: "room.size",
    category: "correct",
    elementIds: ["w1", "w2", "w3", "w4"],
    levelId: null,
    roomId: null,
    state: "failed",
    measured: null,
    required: null,
    unit: null,
    test: null,
    basis: { kind: "rule-of-thumb", source: null, jurisdiction: null },
    provisional: false,
    detail: { code: "golden", params: {} },
    satisfy: null,
    missing: [],
    trusts: [],
    findings: [],
    findingElements: {},
    ...over,
  };
}

function retired(code: Retired["code"], over: Partial<Retired> = {}): Retired {
  return { obligation: obligation({ kind: "structure.load-path" }), code, wasOpen: false, movedTo: ["a", "b", "c"], newlyNeeded: ["n1", "n2", "n3", "n4"], from: "wall", to: "railing", ...over };
}

/** Every entry of the tables that moved, through the functions that say them. */
function tableLines(inputs: Inputs): string[] {
  const lines: string[] = [];
  for (const code of inputs.codes) {
    const issue = normalizeIssue({ id: `${code}.x`, code, systemId: "golden", severity: "error", message: "Golden message. Second sentence.", elementIds: ["x"], fix: { type: "element.remove", payload: {} } as never });
    lines.push(`finding\t${code}\t${issue.title}\t${issue.suggestion}\t${issue.fixLabel}\t${issue.blocking}\t${issue.groupKey}`);
    lines.push(`finding-many\t${code}\t${groupedTitle(code, 3, "fallback")}\t${groupedSuggestion(code, 3, "fallback")}`);
  }
  for (const severity of ["error", "warning", "info"] as const) {
    const issue = normalizeIssue({ id: "nocode.x", systemId: "golden", severity, message: "A finding with no code. It says more.", elementIds: [], fix: { type: "element.remove", payload: {} } as never });
    lines.push(`finding-default\t${severity}\t${issue.title}\t${issue.suggestion}\t${issue.fixLabel}`);
  }
  lines.push(`finding-grouped-fallback\t${groupedTitle("nocode", 1, "Fallback")}\t${groupedTitle("nocode", 4, "Fallback")}\t${groupedSuggestion("nocode", 4, "fallback")}`);
  for (const kind of ALL_KINDS) lines.push(`kind\t${kind}\t${read.kindWords(kind)}`);
  for (const category of ["complete", "consistent", "correct", "buildable", "documented"] as const) lines.push(`category\t${category}\t${read.categoryWords(category)}`);
  const tests = [null, "at-least", "at-most", "within", "equals", "present"] as const;
  for (const unit of [null, ...UNITS]) {
    for (const [measured, required] of [[1, 0], [12.5, 30], [null, 4], ["thing", "other"]] as const) {
      lines.push(...read.describeObligation(obligation({ unit, measured, required, test: tests[(UNITS.indexOf(unit!) + 2) % tests.length]! })));
      lines.push(...read.describeObligation(obligation({ unit, measured, required, state: "proven", basis: { kind: "code", source: "ABC 9.1", jurisdiction: "alberta", standIn: unit === "mm" ? "US stand-in" : null } })));
      lines.push(...read.describeObligation(obligation({ unit, measured, required, state: "needs-input", detail: { code: "stand-in-missed", params: {} }, missing: [{ what: "site.lot", elementIds: [] }] })));
    }
  }
  for (const what of [...inputs.missing, "rule:nothing-like-it", "an.unknown-key"]) lines.push(...read.describeObligation(obligation({ state: "needs-input", missing: [{ what, elementIds: [] }, { what, elementIds: [] }] })));
  for (const t of [...inputs.trusts, "an.unknown-trust"]) lines.push(...read.describeObligation(obligation({ state: "proven", provisional: true, trusts: [t] })));
  for (const basis of [
    { kind: "code", source: "NBC 9.8", jurisdiction: "canada" },
    { kind: "code", source: "NEC 210", jurisdiction: "us" },
    { kind: "code", source: "ABC 9.5", jurisdiction: "alberta" },
    { kind: "unverified-code", source: "CEC 8-104", jurisdiction: "canada", standIn: "US stand-in NEC 210.20" },
    { kind: "unverified-code", source: "CEC 8-104", jurisdiction: "canada" },
    { kind: "rule-of-thumb", source: null, jurisdiction: null },
    { kind: "unknown", source: null, jurisdiction: null },
  ] as Obligation["basis"][]) lines.push(read.basisWords(basis), ...read.describeObligation(obligation({ basis, state: "proven" })));
  lines.push(...read.describeObligation(obligation({ satisfy: { code: "clear-finding", params: {} } })));
  lines.push(...read.describeObligation(obligation({ satisfy: { code: "add-a-header", params: { minDepthMm: 184, bearingMm: 38 } } })));
  lines.push(...read.describeObligation(obligation({ detail: { code: "support-does-not-reach-beam", params: { end: "left end", gapMm: 120 } } })));
  lines.push(...read.describeObligation(obligation({ elementIds: [], provisional: true, state: "proven" })));
  lines.push(...read.describeObligation(obligation({ basis: { kind: "code", source: "NEC", jurisdiction: "us" }, state: "proven" })));
  for (const why of ["no-calculation", "no-model", "not-written"] as const) lines.push(read.describeNotChecked({ kind: "room.daylight", category: "correct", why }));
  for (const blocking of [true, false]) for (const elementIds of [[], ["a", "b", "c", "d"]]) lines.push(read.describeUnowned({ issueId: "i", code: "arch.wall.short", systemId: "architecture", severity: "error", blocking, elementIds, levelId: null }));
  const codes: Retired["code"][] = ["owner-removed", "storey-removed", "no-longer-owed-by-type", "no-longer-carrying", "duty-moved", "condition-ended", "left-out", "now-kept", "dropped-without-proof"];
  const diff: LedgerDiff = {
    closed: [{ before: obligation({}), after: obligation({ state: "proven" }) }],
    opened: Array.from({ length: 42 }, (_, i) => obligation({ id: `o${i}`, elementIds: i % 2 ? [] : [`e${i}`, "f", "g"] })),
    added: [obligation({ state: "proven" })],
    worsened: [{ before: obligation({ state: "proven" }), after: obligation({}) }],
    changed: [{ before: obligation({}), after: obligation({ measured: 3 }) }],
    removed: [...codes.map((code) => retired(code)), ...codes.map((code) => retired(code, { wasOpen: true, newlyNeeded: [], from: null, to: null }))],
    droppedWithoutProof: [retired("dropped-without-proof")],
    unchanged: 7,
    unowned: { added: [{ issueId: "i", code: "c", systemId: "s", severity: "error", blocking: true, elementIds: ["a"], levelId: null }], removed: [{ issueId: "j", code: "d", systemId: "s", severity: "warning", blocking: false, elementIds: [], levelId: null }] },
    notChecked: { added: [], removed: [] },
    readyBefore: false,
    readyAfter: false,
    readyAfterLedger: true,
  };
  lines.push(...read.describeDiff(diff), ...read.describeDiff({ ...diff, closed: [], opened: [], added: [], worsened: [], changed: [], removed: [], droppedWithoutProof: [], unowned: { added: [], removed: [] }, readyBefore: true, readyAfter: true }));
  for (const code of [...inputs.losses, "not.a-loss"]) {
    for (const why of ["", "some reason the importer wrote", "opening.overlap", "a.code-it-gave", ...inputs.openingWhy]) lines.push(`loss\t${code}\t${why}\t${read.lossWords(code, why)}`);
  }
  for (const also of [undefined, 0, 1, 3]) lines.push(read.leftOutWords({ detail: { code: "x", params: { loss: "wall.crosses", why: "", ...(also === undefined ? {} : { also }) } } }));
  lines.push(read.leftOutWords({ detail: { code: "x", params: { lossEvidence: JSON.stringify([["opening.clamped", "it was too wide"], ["room.use-mapped", ""], ["beam.end-moved", "it was 40 mm off"]]) } } }));
  for (const [table, key] of inputs.labels) lines.push(`label\t${table}\t${key ?? "-"}\t${read.catalogueLabel(table, key)}`);
  for (const type of [...inputs.commands, "not.a-command"]) lines.push(`command\t${type}\t${read.commandLabel(type)}`);
  lines.push(`command\t(none)\t${plainCommandLabel([])}`);
  for (const mode of VIEW_MODES) lines.push(`view\t${mode}\t${read.viewLabel(mode)}`);
  return lines;
}

function findingLines(model: HouseModel): string[] {
  const issues = [...buildContext(model).issues].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const lines = issues.map((i) => `issue\t${i.id}\t${i.code ?? "-"}\t${i.title ?? "-"}\t${i.suggestion ?? "-"}\t${i.fixLabel ?? "-"}`);
  for (const g of groupIssues(issues)) lines.push(`group\t${g.key}\t${g.count}\t${g.title}\t${g.suggestion ?? "-"}\t${g.fixLabel ?? "-"}`);
  return lines;
}

function ledgerLines(ledger: Ledger, before: Ledger | null): string[] {
  const lines = [...read.describeLedger(ledger)];
  for (const o of ledger.obligations) lines.push(...read.describeObligation(o));
  for (const n of ledger.notChecked) lines.push(read.describeNotChecked(n));
  for (const u of ledger.unowned) lines.push(read.describeUnowned(u));
  if (before) lines.push(...read.describeDiff(diffLedgers(before, ledger)));
  return lines;
}

function feedbackLines(model: HouseModel, before: { model: HouseModel; ledger: Ledger } | null): string[] {
  const analysis = analyse(model);
  const namer = namerFor(model);
  const lines = analysis.ledger.obligations.filter((o) => o.state !== "proven").map((o) => problemLine(problemOf(o, namer, analysis.notes)));
  if (before) {
    lines.push(describeDifference(before.ledger, analysis, namer).text);
    lines.push(describeDifference(before.ledger, analysis, namer, addedSince(before.model, model)).text);
  }
  return lines;
}

const hash = (lines: string[]) => ({ lines: lines.length, hash: createHash("sha1").update(lines.join("\n")).digest("hex") });

describe("the English that moved into the tables, on every real house", () => {
  it("says what it always said", () => {
    const write = process.env.HEARTH_WRITE_GOLDEN === "1";
    const dump = process.env.HEARTH_GOLDEN_DUMP;
    const frozen = existsSync(GOLDEN) ? (JSON.parse(readFileSync(GOLDEN, "utf8")) as { inputs: Inputs; tables: ReturnType<typeof hash>; houses: Record<string, Record<string, ReturnType<typeof hash>>> }) : null;
    if (!write) expect(frozen, "the golden is missing: it is written only with HEARTH_WRITE_GOLDEN=1").not.toBeNull();
    const inputs = frozen?.inputs ?? inputsFromTables();
    const sections: Record<string, Record<string, string[]>> = { tables: { all: tableLines(inputs) } };
    let before: { model: HouseModel; ledger: Ledger } | null = null;
    for (const h of realHouses()) {
      if (AT_RANDOM.has(h.label)) continue;
      const model = h.old;
      const ledger = buildLedger(model);
      sections[h.label] = { findings: findingLines(model), ledger: ledgerLines(ledger, before?.ledger ?? null), feedback: feedbackLines(model, before) };
      before = { model, ledger };
    }
    if (dump) {
      for (const [label, parts] of Object.entries(sections)) {
        for (const [part, lines] of Object.entries(parts)) {
          const file = join(dump, `${label.replace(/[^\w.-]+/g, "_")}.${part}.txt`);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, `${lines.join("\n")}\n`);
        }
      }
    }
    const { tables, ...rest } = sections;
    const now = { tables: hash(tables!.all!), houses: Object.fromEntries(Object.entries(rest).map(([label, parts]) => [label, Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, hash(v)]))])) };
    if (write) {
      mkdirSync(dirname(GOLDEN), { recursive: true });
      writeFileSync(GOLDEN, `${JSON.stringify({ inputs, ...now }, null, 2)}\n`);
      return;
    }
    expect(Object.keys(now.houses)).toHaveLength(15);
    expect(Object.keys(now.houses).sort()).toEqual(Object.keys(frozen!.houses).sort());
    expect(now.tables, "the tables say something else").toEqual(frozen!.tables);
    const differ = Object.keys(frozen!.houses).flatMap((label) => Object.keys(frozen!.houses[label]!).filter((part) => JSON.stringify(now.houses[label]![part]) !== JSON.stringify(frozen!.houses[label]![part])).map((part) => `${label} ${part}`));
    expect(differ, `houses whose words changed: ${differ.join(", ")}`).toEqual([]);
  }, 600_000);
});
