import { provideBuildingQuantities } from "@hearth/engine/src/core/quantities";
import { provideBuildingRooms } from "@hearth/engine/src/core/building-rooms";
import { provideBuildingReader } from "@hearth/engine/src/core/building-checks";
import { provideLedgerBuilding } from "@hearth/rules";
import { ledgerFactsOf } from "./ledger-facts";
import { architectureFindings, buildingIdOf, buildingOfDoc, electricalFindings, finishesFindings, furnishingsFindings, hvacFindings, lostOf, plumbingFindings, quantityLines, roofRegionOwners, roomOutlines, shapeIdOf, sourceOf, structureFindings } from "./analysis";

export { check, checkElectrical, checkFinishes, checkFurnishings, checkHvac, checkPlumbing, checkStructure } from "./check";
export { CheckContext } from "./context";
export { ledgerFactsOf } from "./ledger-facts";
export { architectureFindings, electricalFindings, finishesFindings, furnishingsFindings, hvacFindings, plumbingFindings, structureFindings, MaterialListUnavailable, quantityLines, buildingIdOf, buildingOfDoc, inShape, rememberSource, resolveSourcesWith, shapeIdOf, sourceOf, type CheckSource } from "./analysis";

// Loading this package is what lets the engine's architecture system check a house (core/building-checks.ts).
provideBuildingReader("architecture", architectureFindings);
provideBuildingReader("plumbing", plumbingFindings);
provideBuildingReader("electrical", electricalFindings);
provideBuildingReader("hvac", hvacFindings);
provideBuildingReader("finishes", finishesFindings);
provideBuildingReader("furnishings", furnishingsFindings);
provideBuildingReader("structure", structureFindings);

provideBuildingRooms(roomOutlines);

// The material list reads the same building the findings do (core/building-quantities.ts).
provideBuildingQuantities(quantityLines);

// The readiness ledger reads the same building the findings do (packages/rules/src/context.ts).
provideLedgerBuilding((model) => {
  const source = sourceOf(model);
  if (!source) return null;
  const building = buildingOfDoc(source.doc);
  const facts = ledgerFactsOf(building);
  // a wall is named by its run: the piece of a run is said as the run's own id, the one rule everywhere
  const runOf = new Map([...facts.walls.values()].flatMap((run) => run.pieces.map((piece): [string, string] => [piece, run.id])));
  return { building, back: shapeIdOf(source), forward: buildingIdOf(source, (piece) => runOf.get(piece)), facts, ownerIds: roofRegionOwners(building), lost: lostOf(source) };
});
