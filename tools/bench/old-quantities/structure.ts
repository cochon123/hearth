import { mmToM } from "@/core/geometry/units";
import { isBeam, isPost, isWall } from "@/core/model/guards";
import { wallLengthOf } from "@/core/model/queries";
import { distance } from "@/core/geometry/points";
import type { WallElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import type { QuantityLine } from "@/core/quantities";

/** Installed budget rates in US dollars. */
const STRUCTURE_RATES_USD = { beamM: 85, post: 120 } as const;

export function structureQuantities(model: HouseModel): QuantityLine[] {
  const lines: QuantityLine[] = [];
  const beams = Object.values(model.elements).filter(isBeam);
  if (beams.length) {
    const metres = beams.reduce((s, b) => s + mmToM(distance(b.a, b.b)), 0);
    lines.push({
      id: "struct.qty.beams",
      systemId: "structure",
      kind: "beam",
      label: "Beams",
      quantity: Math.round(metres * 100) / 100,
      unit: "m",
      unitCostUsd: STRUCTURE_RATES_USD.beamM,
      elementIds: beams.map((b) => b.id),
    });
  }
  const posts = Object.values(model.elements).filter(isPost);
  if (posts.length) {
    lines.push({
      id: "struct.qty.posts",
      systemId: "structure",
      kind: "post",
      label: "Posts",
      quantity: posts.length,
      unit: "ea",
      unitCostUsd: STRUCTURE_RATES_USD.post,
      elementIds: posts.map((p) => p.id),
    });
  }
  const lb = Object.values(model.elements).filter(
    (el): el is WallElement => isWall(el) && el.isLoadBearing,
  );
  if (lb.length) {
    const metres = lb.reduce((s, w) => s + mmToM(wallLengthOf(w)), 0);
    lines.push({
      id: "struct.qty.lb-walls",
      systemId: "structure",
      kind: "wall",
      label: "Load-bearing walls (priced with the walls)",
      quantity: Math.round(metres * 100) / 100,
      unit: "m",
      priced: false,
      elementIds: lb.map((w) => w.id),
    });
  }
  return lines;
}
