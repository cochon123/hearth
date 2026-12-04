/**
 * The ledger now, held against the frozen one (`packages/rules/fixtures/ledger-old.json`): every difference, as the rows `ledger-reasons.ts` explains. Used by the test that holds the ledger to the inventory
 * (`ledger-frozen.test.ts`) and by the tool that writes the inventory (`ledger-differences.ts`).
 */
import { discover } from "../../packages/model/scripts/sources";
import { importHouse } from "../../packages/model/src/adapter";
import { buildContext, buildLedger, type LedgerContext } from "../../packages/rules/src/index";
import "../../packages/checks/src/index";
import frozen from "../../packages/rules/fixtures/ledger-old.json";
import { identityOf, rowOf } from "./ledger-identity";
import { parse, type Ctx } from "./ledger-reasons";

interface Frozen { summary: Record<string, number>; ready: boolean; unowned: string[]; obligations: string[] }

export type Source = ReturnType<typeof discover>[number];

/** The rows that differ between the frozen ledger and the one now, for one house, with what it takes to explain them. */
export function compareHouse(s: Source, context: LedgerContext = buildContext(s.house)): { rows: string[]; ctx: Omit<Ctx, "rows"> } {
  const old = (frozen as unknown as Record<string, Frozen>)[s.label]!;
  const ledger = buildLedger(s.house, context);
  const said = identityOf(s.house);
  const ids = new Map([...said.names].map(([id, name]) => [name, id]));
  const actual: string[] = [];
  const summary = { total: ledger.summary.total, proven: ledger.summary.proven, provenUs: ledger.summary.provenUs, provisional: ledger.summary.provisional, failed: ledger.summary.failed, needsInput: ledger.summary.needsInput, notChecked: ledger.summary.notChecked, unownedBlocking: ledger.summary.unownedBlocking, unownedOther: ledger.summary.unownedOther, advice: ledger.summary.advice };
  for (const [k, v] of Object.entries(summary)) if (old.summary[k] !== v) actual.push(`${s.label}\tsummary.${k}\t${old.summary[k]} -> ${v}`);
  if (old.ready !== ledger.ready) actual.push(`${s.label}\tready\t${old.ready} -> ${ledger.ready}`);
  const count = (rows: string[]) => rows.reduce((m, r) => m.set(r, (m.get(r) ?? 0) + 1), new Map<string, number>());
  const diffRows = (kind: string, before: string[], after: string[]) => {
    const a = count(before), b = count(after);
    for (const row of new Set([...a.keys(), ...b.keys()])) {
      const delta = (b.get(row) ?? 0) - (a.get(row) ?? 0);
      if (delta) actual.push(`${s.label}\t${kind} ${delta > 0 ? "GAINED" : "LOST"} ${Math.abs(delta)}\t${row}`);
    }
  };
  diffRows("unowned", old.unowned, ledger.unowned.map((u) => `${u.code ?? ""}\t${u.blocking}`));
  // a row is the obligation's whole identity and what it rests on (`ledger-identity.ts`): a swapped circuit, another host wall or another clause is a different row
  diffRows("obligation", old.obligations, ledger.obligations.map((o) => rowOf(o, said)));
  const built = context.building!;
  // the importer's own record of what it left out, from an import of its own: the reasons that rest on a loss never read what the ledger was given
  for (const wall of new Set([...built.building.walls.map((w) => built.forward(built.back(w.wall))),
    ...Object.entries(ledger.facts.elements).filter(([, f]) => f.carries).map(([id]) => id)])) {
    actual.push(`${s.label}\tcarrying\t${said(wall)}\t${String(ledger.facts.elements[wall]?.carries === true)}`);
  }
  const imported = importHouse(s.house);
  const losses = imported.ok ? imported.history.losses : [];
  return { rows: actual, ctx: { label: s.label, shape: s.house, built, ledger, losses, nameOf: (id) => said.names.get(id) ?? id, idOf: (name) => ids.get(name) ?? (name.startsWith("stack_") && ids.has(name.slice("stack_".length)) ? `stack_${ids.get(name.slice("stack_".length))}` : name) } };
}

export function compareAll(sources: readonly Source[]): { label: string; rows: string[]; ctx: Omit<Ctx, "rows"> }[] {
  return sources.map((s) => ({ label: s.label, ...compareHouse(s) }));
}

export const parseRows = (rows: string[]) => rows.map(parse);
