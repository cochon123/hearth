/**
 * What is wrong with the furniture of a resolved building: a piece that is not in the collection, a kitchen appliance that stands outside the kitchen or far from the sink, a piece outside every
 * room. Read from the building's furniture, rooms and plumbing fixtures. Ids are the building's; the editor maps them back to the shape's.
 */
import { furnishingStandsOutside } from "@hearth/model";
import { pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { FURNISHING_CATALOG, KITCHEN_APPLIANCES, KITCHEN_LEG_MAX_MM } from "@hearth/engine/src/systems/furnishings/catalog";
import { formatModelLength, type CheckContext } from "./context";

export function validateFurnishings(c: CheckContext): Issue[] {
  const issues: Issue[] = [];
  const kitchens = c.rooms.filter((room) => room.roomType === "kitchen");
  const sinks = c.building.fixtures.filter((f) => f.kind === "kitchen-sink");
  for (const piece of c.building.furniture) {
    const at = { x: piece.at.x / 10, y: piece.at.y / 10 };
    const name = c.name("furnishings", piece.furniture);
    const known = (FURNISHING_CATALOG as Record<string, { label: string } | undefined>)[piece.kind];
    if (!known) {
      issues.push({ id: `furnishings.unknown.${piece.furniture}`, systemId: "furnishings", severity: "error", message: `${name ?? "Piece"} is not in the collection.`, elementIds: [piece.furniture], levelId: piece.storey });
    }
    const inside = c.rooms.some((room) => room.levelId === piece.storey && pointInPolygon(at, room.polygon));
    const levelKitchens = kitchens.filter((room) => room.levelId === piece.storey);
    const label = name ?? known?.label ?? "Appliance";
    if (KITCHEN_APPLIANCES.has(piece.kind) && levelKitchens.length && !levelKitchens.some((room) => pointInPolygon(at, room.polygon))) {
      issues.push({
        id: `furnishings.appliance.outside-kitchen.${piece.furniture}`,
        systemId: "furnishings",
        severity: "warning",
        code: "furnishings.appliance.outside-kitchen",
        title: `${label} stands outside the kitchen`,
        // In no room at all, the kitchen's outline usually just stops short of where it stands.
        message: inside
          ? `“${label}” is not in a kitchen, so cooking means crossing the house between it and the counters.`
          : `“${label}” stands where no room is drawn: the kitchen's outline leaves that spot out.`,
        suggestion: inside ? "Move it back into the kitchen, along its counters." : "Extend the kitchen's outline to take in where it stands, or move it into the kitchen.",
        elementIds: inside ? [piece.furniture] : [piece.furniture, ...levelKitchens.map((room) => room.id)],
        levelId: piece.storey,
      });
    }
    const nearest = Math.min(...sinks.filter((s) => s.storey === piece.storey).map((s) => Math.hypot(s.at.x / 10 - at.x, s.at.y / 10 - at.y)));
    if (KITCHEN_APPLIANCES.has(piece.kind) && Number.isFinite(nearest) && nearest > KITCHEN_LEG_MAX_MM) {
      issues.push({
        id: `furnishings.appliance.far.${piece.furniture}`,
        systemId: "furnishings",
        severity: "warning",
        code: "furnishings.appliance.far",
        title: `${label} is far from the sink`,
        message: `“${label}” is about ${formatModelLength(c, nearest)} from the kitchen sink. Cooks keep the sink, range and fridge within a few steps of each other.`,
        suggestion: "Move it closer to the sink, along the kitchen counters.",
        elementIds: [piece.furniture],
        levelId: piece.storey,
      });
    }
    // a terrace table or a planter belongs outside: the model carries it where no room is (`furnishingStandsOutside`), and it is not a piece that is missing its room
    if (!inside && !furnishingStandsOutside(piece.kind)) {
      issues.push({ id: `furnishings.outside-room.${piece.furniture}`, systemId: "furnishings", severity: "info", message: `${name ?? "Piece"} sits outside a named room.`, elementIds: [piece.furniture], levelId: piece.storey });
    }
  }
  return issues;
}
