import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import type { Command } from "@hearth/engine/src/core/commands/types";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { ledgerBuildingOf, type BuildingOfHouse } from "../context";

/**
 * What the building measures about every member that something else can hold up, keyed by that member's id as the drawing says it. Each value is whatever the compiler's own structure product gives
 * for it with the walls as they stand: how each end of a beam rests and its longest span, a floor's or a roof's span, a roof's edge, the edges of a stairwell and the way down of a wall or post.
 */
function snapshot(built: BuildingOfHouse): Map<string, string> {
  const out = new Map<string, string>();
  const s = built.facts.structure;
  const shape = (id: string) => built.back(built.ownerIds[id] ?? id);
  const put = (id: string, part: string, value: unknown) => out.set(`${shape(id)}\u0000${part}`, JSON.stringify(value));
  for (const beam of s.beams) {
    put(beam.id, "ends", beam.ends);
    put(beam.id, "span", beam.longestSpanMm);
  }
  for (const span of s.spans) put(span.region, span.kind, [span.spanMm, span.ok]);
  for (const edge of s.roofEdges) put(edge.roof, "roof-edge", [edge.ok, edge.unsupportedMm]);
  for (const opening of s.stairOpenings) put(opening.upper, "stair-opening", [opening.ok, opening.longestUnsupportedMm]);
  for (const path of s.loadPaths) put(path.element, "load-path", [path.supported, path.unsupportedMm, path.nothingBelow]);
  return out;
}

/**
 * The members that rest on the wall `except`, by the building's own measurement: every member whose support, span or unsupported run comes out different in the building of the changed house. A beam end,
 * a floor span, a roof, a stairwell edge, a wall or post above. A member the changed house has and the house did not (a wall the plan now needs to carry) is not counted: what it holds never rested on the
 * target. Nothing is guessed from where things are drawn; a house the importer cannot read rests nothing on anything.
 */
export function supportedBy(house: HouseModel, change: readonly Command[], except: string): string[] {
  const was = ledgerBuildingOf(house);
  const now = ledgerBuildingOf(applyCommandsToClone(house, change));
  if (!was || !now) return [];
  const before = snapshot(was);
  const after = snapshot(now);
  const ids = new Set<string>();
  for (const [key, value] of before) if (after.get(key) !== value) ids.add(key.split("\u0000")[0]!);
  return [...ids].filter((id) => id !== except && house.elements[id] !== undefined).sort();
}
