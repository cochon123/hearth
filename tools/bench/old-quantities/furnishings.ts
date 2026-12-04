import { addToGroup } from "@/systems/groups";
import type { HouseModel } from "@/core/model/types";
import type { QuantityLine } from "@/core/quantities";
import { pluralize } from "@/core/text";
import { specFor, type FurnishingType } from "@/systems/furnishings/catalog";
import { isFurnishing } from "@/systems/furnishings/elements";

export function furnishingsQuantities(model: HouseModel): QuantityLine[] {
  const byType = new Map<FurnishingType, string[]>();
  for (const el of Object.values(model.elements)) {
    if (!isFurnishing(el)) continue;
    addToGroup(byType, el.objectType, el.id);
  }
  const lines: QuantityLine[] = [];
  for (const [type, elementIds] of byType) {
    const spec = specFor(type);
    lines.push({
      id: `furn.qty.${type}`,
      systemId: "furnishings",
      kind: "furnishings.object",
      label: pluralize(elementIds.length, spec.label),
      quantity: elementIds.length,
      unit: "ea",
      unitCostUsd: spec.unitCostUsd,
      elementIds,
    });
  }
  return lines;
}
