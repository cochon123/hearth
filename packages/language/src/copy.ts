/**
 * A private copy of the house.
 *
 * Work on a copy never reaches the house until it is kept. While a copy is open, every action (the new ones and the
 * whole catalogue) sees and changes the copy, so nothing the design partner does half-way is ever on screen or in the
 * saved house. Keeping puts the whole difference into the house as one change, after checking that nobody changed
 * the same pieces in the meantime; throwing it away leaves the house exactly as it was.
 */
import "@hearth/checks";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { collectQuantities } from "@hearth/engine/src/core/quantities";
import { houseUnits } from "@hearth/engine/src/core/model/settings";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { mergeCommandHandlers, runAllValidation } from "@hearth/engine/src/core/registry";
import { diffElementIds } from "@hearth/engine/src/ai/diff";
import type { ToolContext } from "@hearth/engine/src/agent/tools/types";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { buildLedger, type Ledger } from "@hearth/rules";
import { sameValue } from "./equal";
import { analyse, describeDifference, namerFor, addedSince, type Difference } from "./feedback";
import { applyTransaction, planTransaction, type Reason } from "./transaction";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));

export interface PrivateCopy {
  /** The house as it was when the copy was opened. */
  readonly baseline: HouseModel;
  model: HouseModel;
  /** How many changes have gone into the copy. */
  changes: number;
}

/** One design pass: what it started from, and the private copy if one is open. */
export class Session {
  /** The house the pass started from; every report is measured from here. */
  readonly turnStart: HouseModel;
  copy: PrivateCopy | null = null;
  /** The context of the house itself, as the last action saw it. */
  real: ToolContext;
  /** What the pass did with copies, for the record. */
  readonly record = { opened: 0, kept: 0, discarded: 0, keptAtEnd: 0, refused: 0, questions: 0, changes: 0 };
  private startLedger: Ledger | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(real: ToolContext) {
    this.real = real;
    this.turnStart = real.passStart?.() ?? real.getModel();
  }

  /** Steps that change the copy or the house run one after another, even when the model asks for several at once. */
  serially<T>(step: () => Promise<T> | T): Promise<T> {
    const result = this.chain.then(step, step);
    this.chain = result.catch(() => undefined);
    return result;
  }

  ledgerAtStart(): Ledger {
    return (this.startLedger ??= buildLedger(this.turnStart));
  }

  /** The house the design partner is working on: the copy when one is open. */
  workingModel(): HouseModel {
    return this.copy?.model ?? this.real.getModel();
  }

  open(): PrivateCopy {
    if (!this.copy) {
      const baseline = this.real.getModel();
      this.copy = { baseline, model: baseline, changes: 0 };
      this.record.opened += 1;
    }
    return this.copy;
  }
}

const sessions = new WeakMap<object, Session>();

/** The session of this design pass, started the first time an action runs in it. Null when the host gives no scope. */
export function sessionOf(ctx: ToolContext): Session | null {
  if (!ctx.scope) return null;
  let session = sessions.get(ctx.scope);
  if (!session) {
    session = new Session(ctx);
    sessions.set(ctx.scope, session);
  }
  return session;
}

/** The session of a design pass, if any action has run in it. */
export function existingSession(scope: object): Session | null {
  return sessions.get(scope) ?? null;
}

/** What every action sees while a private copy is open. */
function onCopy(ctx: ToolContext, session: Session): ToolContext {
  const copy = session.copy!;
  const picture = ctx.captureModel;
  return {
    ...ctx,
    getModel: () => copy.model,
    apply(commands: Command[]) {
      const before = copy.model;
      let next = before;
      for (const command of commands) next = reduce(next, command);
      copy.model = next;
      if (next !== before) copy.changes += 1;
      const diff = diffElementIds(before, next);
      return { addedIds: diff.addedIds, changedIds: diff.changedIds, removedIds: diff.removedIds };
    },
    validate: () => runAllValidation(copy.model, ANALYSIS_SYSTEMS),
    validateAfterMutation: () => runAllValidation(copy.model, ANALYSIS_SYSTEMS),
    quantities: () => collectQuantities(copy.model),
    // The person is looking at the house itself: nothing about a copy is selected, lit or followed on screen.
    select: () => undefined,
    highlight: () => undefined,
    focus: () => undefined,
    supportsCapture: () => Boolean(picture),
    // A picture is of the copy or it is not taken: a picture of the house on screen would show the wrong house.
    captureView: async (view) => (picture ? picture(copy.model, view === "explore" ? "active" : view) : null),
    reviewVisual: undefined,
    units: () => houseUnits(copy.model.settings),
  };
}

/** The lens the catalogue puts in front of every action. */
export function languageLens(ctx: ToolContext): ToolContext {
  const session = sessionOf(ctx);
  if (!session) return ctx;
  session.real = ctx;
  return session.copy ? onCopy(ctx, session) : ctx;
}

export type Kept =
  | { ok: true; text: string; effect: { addedIds: string[]; changedIds: string[]; removedIds: string[] }; difference: Difference }
  | { ok: false; reasons: Reason[]; text: string };

const sameJson = sameValue;

/** Put the copy into the house as one change. */
export function keepCopy(session: Session): Kept {
  const copy = session.copy;
  if (!copy) return { ok: false, reasons: [], text: "There is no private copy open; nothing to keep." };
  const live = session.real.getModel();
  const namer = namerFor(copy.model);

  // The house moved on while the copy was open: keep only if nothing the copy touches was touched there.
  if (live !== copy.baseline && !sameJson(live, copy.baseline)) {
    const conflicts: Reason[] = [];
    const ids = new Set([...Object.keys(copy.baseline.elements), ...Object.keys(copy.model.elements)]);
    for (const id of ids) {
      if (sameJson(copy.baseline.elements[id], copy.model.elements[id])) continue;
      if (!sameJson(copy.baseline.elements[id], live.elements[id])) {
        conflicts.push({ place: namer.piece(id), message: "This changed in the house while you worked on the copy, and your copy changes it too." });
      }
    }
    for (const level of [...copy.baseline.levels, ...copy.model.levels]) {
      const was = copy.baseline.levels.find((l) => l.id === level.id);
      const mine = copy.model.levels.find((l) => l.id === level.id);
      if (sameJson(was, mine)) continue;
      if (!sameJson(was, live.levels.find((l) => l.id === level.id))) conflicts.push({ place: namer.storey(level.id), message: "This storey changed in the house while you worked on the copy." });
    }
    // Every field the copy writes (the name, the description, each setting) must still be what the copy started from.
    for (const field of writtenFields(copy.baseline, copy.model)) {
      if (!sameJson(field.read(copy.baseline), field.read(live))) {
        conflicts.push({ place: field.place, message: "This changed in the house while you worked on the copy, and your copy changes it too." });
      }
    }
    if (conflicts.length) {
      return {
        ok: false,
        reasons: conflicts,
        text: `Not kept. ${conflicts.length} thing${conflicts.length === 1 ? "" : "s"} changed in the house while you worked on the copy:\n${conflicts.map((c) => `- ${c.place}: ${c.message}`).join("\n")}\nThe copy is still open. Throw it away and redo the change on the house as it is now, or change the copy so it no longer touches these.`,
      };
    }
  }

  const plan = planTransaction(copy.baseline, copy.model);
  if (!plan.ok) {
    return { ok: false, reasons: plan.reasons, text: `Not kept:\n${plan.reasons.map((r) => `- ${r.place ?? "the change"}: ${r.message}`).join("\n")}\nThe copy is still open.` };
  }
  if (plan.commands.length === 0) {
    session.copy = null;
    session.record.kept += 1;
    return { ok: true, text: "The copy had no changes; the house is as it is.", effect: { addedIds: [], changedIds: [], removedIds: [] }, difference: describeDifference(session.ledgerAtStart(), { ledger: session.ledgerAtStart(), notes: new Map() }, namer) };
  }

  // Try it on a clone of the house as it is now. The house itself is touched only when the clone has taken all of it.
  const trial = applyTransaction(live, plan.commands, copy.model);
  if (!trial.ok) {
    return { ok: false, reasons: trial.reasons, text: `Not kept. The house as it is now cannot take this change, and nothing in it was changed:\n${trial.reasons.map((r) => `- ${r.place ?? "the change"}: ${r.message}`).join("\n")}\nThe copy is still open.` };
  }
  const mismatches = mismatched(copy.baseline, copy.model, trial.model, namer);
  if (mismatches.length) {
    return { ok: false, reasons: mismatches, text: `Not kept. The house as it is now would not end up like the copy, and nothing in it was changed:\n${mismatches.map((c) => `- ${c.place}: ${c.message}`).join("\n")}\nThe copy is still open.` };
  }

  const effect = session.real.apply(plan.commands, "Changes from a private copy");
  const merged = session.real.getModel();
  session.copy = null;
  session.record.kept += 1;
  const difference = describeDifference(session.ledgerAtStart(), analyse(merged), namerFor(merged), addedSince(session.turnStart, merged));
  return { ok: true, text: `Kept. The house now has these changes.\n${difference.text}`, effect, difference };
}

/** The house's own fields a copy has changed, each with how to read it from a house. */
function writtenFields(baseline: HouseModel, model: HouseModel): { place: string; read: (house: HouseModel) => unknown }[] {
  const fields: { place: string; read: (house: HouseModel) => unknown }[] = [];
  if (!sameJson(baseline.name, model.name)) fields.push({ place: "the house's name", read: (h) => h.name });
  if (!sameJson(baseline.description, model.description)) fields.push({ place: "the house's description", read: (h) => h.description });
  const was = (baseline.settings ?? {}) as Record<string, unknown>;
  const now = (model.settings ?? {}) as Record<string, unknown>;
  for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (!sameJson(was[key], now[key])) fields.push({ place: `setting ${key}`, read: (h) => ((h.settings ?? {}) as Record<string, unknown>)[key] });
  }
  return fields;
}

/** What the clone holds differently from the copy, for everything the copy changed. */
function mismatched(baseline: HouseModel, copy: HouseModel, clone: HouseModel, namer: ReturnType<typeof namerFor>): Reason[] {
  const out: Reason[] = [];
  const ids = new Set([...Object.keys(baseline.elements), ...Object.keys(copy.elements)]);
  for (const id of ids) {
    if (sameJson(baseline.elements[id], copy.elements[id])) continue;
    if (!sameJson(copy.elements[id], clone.elements[id])) out.push({ place: namer.piece(id), message: "It would not end up as it is in the copy." });
  }
  for (const level of [...baseline.levels, ...copy.levels]) {
    if (sameJson(baseline.levels.find((l) => l.id === level.id), copy.levels.find((l) => l.id === level.id))) continue;
    if (!sameJson(copy.levels.find((l) => l.id === level.id), clone.levels.find((l) => l.id === level.id))) out.push({ place: namer.storey(level.id), message: "It would not end up as it is in the copy." });
  }
  for (const field of writtenFields(baseline, copy)) {
    if (!sameJson(field.read(copy), field.read(clone))) out.push({ place: field.place, message: "It would not end up as it is in the copy." });
  }
  return out;
}


export function discardCopy(session: Session): boolean {
  if (!session.copy) return false;
  session.copy = null;
  session.record.discarded += 1;
  return true;
}

/**
 * The end of a design pass. A copy still open is kept, so work is never lost silently, and the record says it was
 * kept at the end rather than by the design partner.
 */
export function settleCopy(scope: object, ctx: ToolContext): { settled: "none" | "kept" | "refused"; text: string } {
  const session = existingSession(scope);
  if (!session?.copy) return { settled: "none", text: "" };
  session.real = ctx;
  const kept = keepCopy(session);
  if (kept.ok) {
    session.record.keptAtEnd += 1;
    return { settled: "kept", text: kept.text };
  }
  session.record.refused += 1;
  discardCopy(session);
  return { settled: "refused", text: kept.text };
}
