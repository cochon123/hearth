import type { HouseModel } from "@/core/model/types";
import { ductCapacityIn, ductDemandIn } from "./flow-core";
import { isHvacDuct, isHvacRegister, type HvacDuctElement } from "./elements";

export function downstreamCfm(model: HouseModel, ductId: string): number {
  const visited = new Set<string>();
  const walk = (id: string): number => {
    if (visited.has(id)) return 0;
    visited.add(id);
    const el = model.elements[id];
    if (!el) return 0;
    if (isHvacRegister(el)) return el.cfmDesign;
    if (!isHvacDuct(el)) return 0;
    let sum = 0;
    if (el.toId) sum += walk(el.toId);
    for (const other of Object.values(model.elements)) {
      if (!isHvacDuct(other) || other.id === el.id) continue;
      if (other.fromId === el.id) sum += walk(other.id);
    }
    return sum;
  };
  const via = walk(ductId);
  if (via > 0) return via;
  const duct = model.elements[ductId];
  if (!duct || !isHvacDuct(duct)) return 0;
  const origin = duct.points[0];
  if (!origin) return 0;
  let best = 0;
  let bestD = Infinity;
  for (const el of Object.values(model.elements)) {
    if (!isHvacRegister(el) || el.levelId !== duct.levelId) continue;
    const d = Math.hypot(el.position.x - origin.x, el.position.y - origin.y);
    if (d < bestD) {
      bestD = d;
      best = el.cfmDesign;
    }
  }
  return best;
}

/** Compute every duct's demand in one graph pass for validation. */
export function downstreamCfmMap(model: HouseModel): Map<string, number> {
  const ducts = Object.values(model.elements).filter(isHvacDuct);
  const registers = Object.values(model.elements).filter(isHvacRegister);
  return ductDemandIn(
    ducts.map((d) => ({ id: d.id, levelId: d.levelId, direction: d.ductType === "return" ? "return" as const : "supply" as const, from: d.fromId, to: d.toId, origin: d.points[0] })),
    registers.map((r) => ({ id: r.id, levelId: r.levelId, position: r.position, cfm: r.cfmDesign })),
  );
}

export function ductCapacityCfm(duct: HvacDuctElement): number {
  if (duct.shape === "rectangular" && duct.sizeMm) return ductCapacityIn({ shape: "rectangular", widthMm: duct.sizeMm[0], heightMm: duct.sizeMm[1] });
  if (duct.diameterMm) return ductCapacityIn({ shape: "round", widthMm: duct.diameterMm, heightMm: 0 });
  return 0;
}
