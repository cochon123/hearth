import type { LedgerContext } from "../context";
import type { LostFact } from "../building-facts";
import { isOwedLoss, LOSSES } from "../left-out";
import { BASIS } from "../basis";
import { failed, type Subject } from "../make";
import type { Owed } from "../owed";

const no = { measured: 0, required: 1, unit: "yes-no" as const, test: "equals" as const, basis: BASIS.ruleOfThumb };

/**
 * Everything the importer left out of the building, is owed (`left-out.ts`): one failed debt for each element, in the id the building knows it by (the drawing's, where the
 * building has nothing under it). A house that lost something on the way in cannot be ready until the drawing is fixed, so readiness never improves because something was dropped.
 *
 * The importer's record says each loss at an element of the drawing; the debt is written for each (a line the importer drew for itself is not one), and when an element has several
 * losses the first is the one named, with the number of the others.
 */
export function lostObligations(ctx: LedgerContext, out: Owed): void {
  const built = ctx.building;
  if (!built) return;
  const byElement = new Map<string, LostFact[]>();
  // A floor or whole-house loss is one debt for each place and kind.
  const byScope = new Map<string, LostFact[]>();
  for (const loss of built.lost) {
    if (!isOwedLoss(loss.code)) continue;
    if (loss.about) {
      const key = `${loss.code}:${loss.about === "house" ? "house" : built.forward(loss.at)}`;
      byScope.set(key, [...(byScope.get(key) ?? []), loss]);
      continue;
    }
    const list = byElement.get(loss.at) ?? [];
    // (the importer can say the same thing twice about one element)
    if (!list.some((l) => l.code === loss.code && l.why === loss.why)) list.push(loss);
    byElement.set(loss.at, list);
  }
  const owned = new Map<string, string>();
  for (const [at, losses] of [...byElement].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const el = ctx.model.elements[at];
    const id = built.forward(at);
    // two elements of the drawing that stand for one thing of the building are owed once each, in their own id
    const key = owned.has(id) ? at : id;
    owned.set(key, at);
    const first = losses[0]!;
    const s: Subject = { key, elementIds: [key], levelId: el ? built.forward(el.levelId) : null };
    const removed = losses.some((loss) => Object.hasOwn(LOSSES, loss.code) && !LOSSES[loss.code]!.stays);
    const evidence = losses.map((loss) => [loss.code, loss.why]);
    out.add(failed("house.element-kept", s, no, {
      code: "left-out",
      params: { loss: first.code, why: first.why, also: losses.length - 1, lossEvidence: JSON.stringify(evidence), removed: removed ? 1 : 0 },
    }, { code: "redraw-it-so-the-house-can-hold-it-or-remove-it", params: {} }));
  }
  for (const [key, losses] of [...byScope].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const first = losses[0]!;
    const storey = key.slice(key.lastIndexOf(":") + 1);
    const s: Subject = { key, elementIds: [], levelId: first.about === "house" ? null : storey };
    out.add(failed("house.element-kept", s, no, { code: "left-out", params: { loss: first.code, why: first.why, also: losses.length - 1 } }, { code: "redraw-it-so-the-house-can-hold-it-or-remove-it", params: {} }));
  }
}
