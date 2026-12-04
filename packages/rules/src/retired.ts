import { CARRYING_KINDS, houseDutyHolds, owes } from "./duties";
import { LOSSES } from "./left-out";
import type { Ledger, Obligation, Retired } from "./types";

/** The part of an obligation id after `kind:`. Whole-house and per-storey debts have no element in it. */
function keyOf(o: Obligation): string {
  return o.id.slice(o.kind.length + 1);
}

/**
 * The members a debt is about, as opposed to the things it merely leans on. An opening's fit is about the opening, not
 * the wall it sits in; a wall-line's bracing is about every wall of the line. Only the owners going away can end a debt
 * by "the thing was taken away".
 */
function ownersOf(o: Obligation): string[] {
  return o.kind === "structure.lateral-bracing" ? o.elementIds : o.elementIds.slice(0, 1);
}

/**
 * Say why `o`, owed before, is not owed now. Reads only the two ledgers.
 */
export function explainRemoval(o: Obligation, before: Ledger, after: Ledger): Retired {
  const wasOpen = o.state !== "proven";
  const result = (code: Retired["code"], extra: Partial<Retired> = {}): Retired => ({ obligation: o, code, wasOpen, newlyNeeded: [], movedTo: [], from: null, to: null, ...extra });
  const there = after.facts.elements;
  const was = before.facts.elements;

  // A debt about the house or a storey.
  if (o.elementIds.length === 0) {
    const key = keyOf(o);
    // a loss about a whole floor (`house.element-kept:<code>:<storey>`): the floor is gone, or the drawing is fixed so that the house holds it
    if (o.kind === "house.element-kept") {
      return o.levelId === null || after.facts.levelIds.includes(o.levelId) ? result("now-kept") : result("storey-removed");
    }
    if (key.startsWith("level:") && !after.facts.levelIds.includes(key.slice("level:".length))) return result("storey-removed");
    const holds = houseDutyHolds(o.kind, key, after.facts);
    return holds === false ? result("condition-ended") : result("dropped-without-proof");
  }

  // The thing it was about is gone.
  const owners = ownersOf(o).map((id) => before.facts.ownerIds?.[id] ?? id);
  const gone = owners.filter((id) => !there[id]);
  if (gone.length > 0 && gone.length === owners.length) {
    // These walls carry weight now and did not before, on the same storey: the building's bearing needs them. That is what is known. Whether the removed wall's weight reaches them is for the members it held up to show.
    const removed = gone.map((id) => was[id]).find((f) => f?.carries);
    const newlyNeeded = removed
      ? Object.keys(there).filter((id) => there[id]!.carries && was[id] && !was[id]!.carries && there[id]!.levelId === removed.levelId)
      : [];
    return result("owner-removed", { newlyNeeded });
  }
  // Part of a wall-line is gone and the rest of it is still owed under the same line: the line is regrouped, checked below.

  // The piece is in the drawing still, but the house no longer holds it: the importer left it out (a beam whose support was taken away), and being kept is what it owes now.
  if (after.obligations.some((a) => a.kind === "house.element-kept" && (a.detail.params.removed === 1 || (a.detail.params.removed === undefined && !LOSSES[String(a.detail.params.loss)]?.stays)) && owners.includes(a.elementIds[0]!))) return result("left-out");

  // The thing is there. A piece the importer had left out, and the house holds now, owes what it owes on its own: its debt of being left out is met, not dropped.
  if (o.kind === "house.element-kept") return result("now-kept");

  // Did what it is change what it owes?
  const owner = owners[0] ?? o.elementIds[0]!;
  const prior = was[owner];
  const now = there[owner];
  if (prior && now && prior.type !== now.type) {
    const owesNow = owes(o.kind, now);
    if (owesNow === false) return result("no-longer-owed-by-type", { from: prior.type, to: now.type });
    return result("dropped-without-proof", { from: prior.type, to: now.type });
  }

  // A wall that no longer carries load no longer owes what only a carrying wall owes.
  if (CARRYING_KINDS.has(o.kind)) {
    const wall = o.elementIds.map((id) => there[id]).find((f) => f?.carries !== undefined);
    if (wall && wall.carries === false) {
      return result("no-longer-carrying");
    }
  }
  // The same duty, owed by the same walls under another id: a wall-line that was regrouped. Only a wall-line can be regrouped, and
  // only when every wall of it that is still there stands in the new line, on the same storey. A shared host or support is not lineage.
  if (o.kind === "structure.lateral-bracing") {
    const surviving = o.elementIds.filter((id) => there[id]);
    const heir = after.obligations.filter(
      (a) => a.kind === o.kind && a.levelId === o.levelId && surviving.length > 0 && surviving.every((id) => a.elementIds.includes(id)),
    );
    if (heir.length === 1) return result("duty-moved", { movedTo: heir.map((a) => a.id) });
  }
  // The owner is there, of the same type, still owing, and the debt has gone.
  return result("dropped-without-proof");
}
