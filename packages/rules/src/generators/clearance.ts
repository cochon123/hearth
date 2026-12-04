import { isBeam, isDoor, isPost } from "@hearth/engine/src/core/model/guards";
import { isFinish } from "@hearth/engine/src/systems/finishes/elements";
import { isFurnishing } from "@hearth/engine/src/systems/furnishings/elements";
import { isElectricalPanel } from "@hearth/engine/src/systems/electrical/elements";
import { isHvacEquipment } from "@hearth/engine/src/systems/hvac/elements";
import { isPlumbingFixture, isPlumbingRun } from "@hearth/engine/src/systems/plumbing/elements";
import { furnishingFitOf, pipeStructureOf } from "../exposure";
import { BASIS } from "../basis";
import type { LedgerContext } from "../context";
import { byCheck, type Subject } from "../make";
import type { Owed } from "../owed";

/**
 * Nothing passes through anything else. Each solid thing owes clear space, each door owes a clear
 * swing, each pipe owes a way through the structure. The engine finds clashes by looking
 * for them, so each of these stands only until a clash is found.
 */
export function clearanceObligations(ctx: LedgerContext, out: Owed): void {
  const els = Object.values(ctx.model.elements);
  const basis = BASIS.ruleOfThumb;
  const subj = (id: string, levelId: string): Subject => ({ key: id, elementIds: [id], levelId });
  const hasStructure = els.some((e) => isBeam(e) || isPost(e));
  for (const el of els) {
    if (isFurnishing(el)) {
      out.add(byCheck("clearance.solid", subj(el.id, el.levelId), basis));
      out.add(furnishingFitOf(ctx.model, el));
    } else if (isPlumbingFixture(el) || isHvacEquipment(el) || isElectricalPanel(el)) {
      out.add(byCheck("clearance.solid", subj(el.id, el.levelId), basis));
    } else if (isDoor(el)) {
      out.add(byCheck("clearance.door", subj(el.id, el.levelId), basis));
    } else if (isPlumbingRun(el)) {
      out.add(byCheck("clearance.service-run", subj(el.id, el.levelId), basis));
      if (hasStructure && isPlumbingRun(el)) out.add(pipeStructureOf(ctx.model, el));
    } else if (isFinish(el)) {
      out.add(byCheck("finish.suitability", subj(el.id, el.levelId), BASIS.unknown));
    }
  }
}
