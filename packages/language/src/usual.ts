/**
 * The usual values for a piece written the way a person would: "a door on that wall", "a toilet here".
 *
 * The catalogue's own add actions know what every field is when it is not given. This hands each new (or changed)
 * piece to them (`completeElement`, in the engine) and says, in the step's feedback, every value that was put in and
 * every typed value that was replaced by the catalogue's own. Nothing is filled in silently.
 */
import type { HouseElement } from "@hearth/engine/src/core/model/elements";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { completeElement, type FilledField, type ReplacedField } from "@hearth/engine/src/systems/complete-element";
import { sameValue } from "./equal";
import { assignNames } from "./names";
import type { Reason } from "./transaction";

/** A value written into a piece by `docToModel` because the text left it out (its layer). */
export interface Defaulted {
  id: string;
  field: string;
  value: unknown;
}

export interface PieceNote {
  piece: string;
  kind: string;
  filled: FilledField[];
  replaced: ReplacedField[];
  refreshed: ReplacedField[];
}

export type Completed = { ok: true; target: HouseModel; notes: PieceNote[] } | { ok: false; reasons: Reason[] };

/** Every new or changed piece of `target`, finished the way the catalogue would have made it. */
export function completePieces(base: HouseModel, target: HouseModel, defaulted: readonly Defaulted[] = []): Completed {
  const names = assignNames(target);
  const nameOf = (id: string) => names.elements.get(id) ?? names.levels.get(id) ?? id;
  const reasons: Reason[] = [];
  const notes = new Map<string, PieceNote>();
  const note = (element: HouseElement): PieceNote => {
    let entry = notes.get(element.id);
    if (!entry) notes.set(element.id, (entry = { piece: nameOf(element.id), kind: element.kind, filled: [], replaced: [], refreshed: [] }));
    return entry;
  };

  let elements: Record<string, HouseElement> | null = null;
  for (const [id, element] of Object.entries(target.elements)) {
    const was = base.elements[id];
    if (was && (was.kind !== element.kind || sameValue(was, element))) continue;
    const out = completeElement(target, element, was);
    if (out.status === "failed") reasons.push({ place: nameOf(id), message: out.message });
    if (out.status !== "done") continue;
    if (out.filled.length || out.replaced.length || out.refreshed.length) {
      const entry = note(element);
      entry.filled.push(...out.filled);
      entry.replaced.push(...out.replaced);
      entry.refreshed.push(...out.refreshed);
      (elements ??= { ...target.elements })[id] = out.element;
    }
  }
  // A new piece that did not say which layer it belongs to was put on the usual layer for its kind.
  for (const d of defaulted) {
    const element = target.elements[d.id];
    if (!element || base.elements[d.id]) continue;
    note(element).filled.unshift({ field: d.field, value: d.value });
  }
  if (reasons.length) return { ok: false, reasons };
  return { ok: true, target: elements ? { ...target, elements } : target, notes: [...notes.values()] };
}

function valueWords(value: unknown, nameOf: (id: string) => string, target: HouseModel): string {
  if (typeof value === "string") return target.elements[value] ? nameOf(value) : JSON.stringify(value);
  const text = JSON.stringify(value);
  return text.length > 70 ? `${text.slice(0, 67)}…` : text;
}

/** The feedback lines: what was filled in, and what the catalogue's own value replaced. Nothing when nothing was. */
export function describeUsual(notes: readonly PieceNote[], target: HouseModel): string[] {
  if (!notes.length) return [];
  const names = assignNames(target);
  const nameOf = (id: string) => names.elements.get(id) ?? id;
  const lines: string[] = [];
  const filled = notes.filter((n) => n.filled.length);
  if (filled.length) {
    lines.push(`Filled in with the catalogue's usual values, because they were not given (${filled.length} piece${filled.length === 1 ? "" : "s"}); name a field to choose another value:`);
    for (const n of filled) lines.push(`- ${n.piece} (${n.kind}): ${n.filled.map((f) => `${f.field} ${valueWords(f.value, nameOf, target)}`).join(", ")}`);
  }
  const replaced = notes.filter((n) => n.replaced.length);
  if (replaced.length) {
    lines.push(`Demand values come from the catalogue for what the piece is, so the typed ones were replaced (${replaced.length} piece${replaced.length === 1 ? "" : "s"}); change what the piece is to change them:`);
    for (const n of replaced) lines.push(`- ${n.piece} (${n.kind}): ${n.replaced.map((r) => `${r.field} ${valueWords(r.typed, nameOf, target)} → ${valueWords(r.value, nameOf, target)}`).join(", ")}`);
  }
  const refreshed = notes.filter((n) => n.refreshed.length);
  if (refreshed.length) {
    lines.push(`The piece became another kind, so what was still the old kind's usual value is now the new kind's (${refreshed.length} piece${refreshed.length === 1 ? "" : "s"}); a value you had set yourself was left alone:`);
    for (const n of refreshed) lines.push(`- ${n.piece} (${n.kind}): ${n.refreshed.map((r) => `${r.field} ${valueWords(r.typed, nameOf, target)} → ${valueWords(r.value, nameOf, target)}`).join(", ")}`);
  }
  return lines;
}
