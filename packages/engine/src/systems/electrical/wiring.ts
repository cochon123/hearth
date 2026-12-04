import type { Point2 } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import { planOf } from "@/systems/services/plan";
import { connectedWireIds, wireRiserIn, wireTouchesIn, WIRE_TOUCH_MM } from "./analysis";
import { isElectricalPanel, type ElectricalCircuitElement, type ElectricalWireRunElement } from "./elements";
import { panelWorldPosition } from "./position";

export { WIRE_TOUCH_MM };

/** The stored route, not a renderer-generated connection. */
export function wireTouches(wire: ElectricalWireRunElement, point: Point2): boolean {
  return wireTouchesIn(wire, point);
}

/** Vertical links must meet at recorded ends and have a supported riser. */
export function wireRiser(model: HouseModel, a: ElectricalWireRunElement, b: ElectricalWireRunElement): Point2 | undefined {
  return wireRiserIn(planOf(model), a, b);
}

export function connectedWires(model: HouseModel, circuit: ElectricalCircuitElement, wires: ElectricalWireRunElement[]): Set<string> {
  const panel = model.elements[circuit.panelId];
  if (!panel || !isElectricalPanel(panel)) return new Set();
  return connectedWireIds(planOf(model), { id: panel.id, levelId: panel.levelId, position: panelWorldPosition(panel, model) }, wires.map(w => ({ ...w, fittingEnds: [w.fromId, w.toId].filter((id): id is string => !!id) })));
}
