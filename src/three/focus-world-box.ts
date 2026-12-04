import { Box3, Vector3 } from "three";
import type { HouseModel } from "@/core/model/types";
import type { AgentFocus } from "@/editor/store";
import { focusBounds } from "@/editor/canvas/agent-effects";
import { planToWorld } from "./geometry";

/** 3D camera bounds stay in the lazy scene, outside the shared plan effects. */
export function focusWorldBox(model: HouseModel, focus: AgentFocus): Box3 | null {
  const bounds = focusBounds(model, focus);
  if (!bounds) return null;
  const levelIds = new Set<string>();
  if (focus.ids?.length) {
    for (const id of focus.ids) {
      const el = model.elements[id];
      if (el) levelIds.add(el.levelId);
    }
  } else if (focus.levelId) {
    levelIds.add(focus.levelId);
  } else {
    for (const level of model.levels) levelIds.add(level.id);
  }
  const box = new Box3();
  let any = false;
  for (const lid of levelIds) {
    const level = model.levels.find((l) => l.id === lid);
    const elev0 = level?.elevationMm ?? 0;
    const elev1 = elev0 + (level?.heightMm ?? 2700);
    const a = planToWorld(bounds.minX, bounds.minY, elev0);
    const b = planToWorld(bounds.maxX, bounds.maxY, elev1);
    box.expandByPoint(new Vector3(a[0], a[1], a[2]));
    box.expandByPoint(new Vector3(b[0], b[1], b[2]));
    any = true;
  }
  return any && !box.isEmpty() ? box : null;
}
