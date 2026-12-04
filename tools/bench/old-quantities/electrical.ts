import { addToGroup } from "@/systems/groups";
import { mmToM } from "@/core/geometry/units";
import type { HouseModel } from "@/core/model/types";
import type { QuantityLine } from "@/core/quantities";
import {
  BOX_COST_USD,
  BREAKER_COST_USD,
  CABLE_COST_USD_PER_M,
  DEVICE_SPECS,
  PANEL_COST_USD,
  WIRE_WASTE,
} from "@/systems/electrical/catalog";
import type { CableType, ElectricalDeviceType } from "@/systems/electrical/elements";
import { isElectricalCircuit, isElectricalDevice, isElectricalPanel, isElectricalWireRun } from "@/systems/electrical/elements";
import { polylineLength } from "@/core/geometry/points";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function electricalQuantities(model: HouseModel): QuantityLine[] {
  const lines: QuantityLine[] = [];
  const devices = Object.values(model.elements).filter(isElectricalDevice);
  const circuits = Object.values(model.elements).filter(isElectricalCircuit);
  const panels = Object.values(model.elements).filter(isElectricalPanel);
  const wires = Object.values(model.elements).filter(isElectricalWireRun);

  const byType = new Map<ElectricalDeviceType, typeof devices>();
  for (const d of devices) {
    addToGroup(byType, d.deviceType, d);
  }
  for (const [type, list] of byType) {
    const spec = DEVICE_SPECS[type];
    lines.push({
      id: `elec.qty.device.${type}`,
      systemId: "electrical",
      kind: "electrical.device",
      label: spec.label,
      quantity: list.length,
      unit: "ea",
      unitCostUsd: spec.unitCostUsd,
      elementIds: list.map((d) => d.id),
    });
  }

  if (devices.length) {
    lines.push({
      id: "elec.qty.boxes",
      systemId: "electrical",
      kind: "electrical.device",
      label: "Device boxes",
      quantity: devices.length,
      unit: "ea",
      unitCostUsd: BOX_COST_USD,
      elementIds: devices.map((d) => d.id),
    });
  }

  const byCable = new Map<CableType, { lengthMm: number; ids: string[] }>();
  for (const w of wires) {
    const len = polylineLength(w.points) * WIRE_WASTE;
    const cur = byCable.get(w.cableType) ?? { lengthMm: 0, ids: [] };
    cur.lengthMm += len;
    cur.ids.push(w.id);
    byCable.set(w.cableType, cur);
  }
  for (const [cable, cur] of byCable) {
    const metres = mmToM(cur.lengthMm);
    const unit = CABLE_COST_USD_PER_M[cable] ?? 0;
    lines.push({
      id: `elec.qty.wire.${cable.replace(/\s+/g, "-")}`,
      systemId: "electrical",
      kind: "electrical.wire-run",
      label: `${cable} cable (incl. 10% waste)`,
      quantity: round2(metres),
      unit: "m",
      unitCostUsd: unit,
      elementIds: cur.ids,
    });
  }

  const byBreaker = new Map<string, { count: number; ids: string[]; amps: number; poles: number }>();
  for (const c of circuits) {
    const key = `${c.breakerAmps}-${c.poles}`;
    const cur = byBreaker.get(key) ?? { count: 0, ids: [], amps: c.breakerAmps, poles: c.poles };
    cur.count += 1;
    cur.ids.push(c.id);
    byBreaker.set(key, cur);
  }
  for (const [key, cur] of byBreaker) {
    const unit = BREAKER_COST_USD[key] ?? 10;
    lines.push({
      id: `elec.qty.breaker.${key}`,
      systemId: "electrical",
      kind: "electrical.circuit",
      label: `${cur.amps} A ${cur.poles === 2 ? "2-pole" : "1-pole"} breakers`,
      quantity: cur.count,
      unit: "ea",
      unitCostUsd: unit,
      elementIds: cur.ids,
    });
  }

  for (const panel of panels) {
    const unit = PANEL_COST_USD[panel.mainAmps] ?? 200;
    lines.push({
      id: `elec.qty.panel.${panel.id}`,
      systemId: "electrical",
      kind: "electrical.panel",
      label: `${panel.mainAmps} A panel`,
      quantity: 1,
      unit: "ea",
      unitCostUsd: unit,
      elementIds: [panel.id],
    });
  }

  return lines;
}
