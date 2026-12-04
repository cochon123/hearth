import { addToGroup } from "@/systems/groups";
import { mmToM } from "@/core/geometry/units";
import type { HouseModel } from "@/core/model/types";
import type { QuantityLine } from "@/core/quantities";
import {
  DUCT_MATERIAL_LABELS,
  DUCT_TYPE_LABELS,
  EQUIPMENT_LABELS,
  REGISTER_LABELS,
  UNIT_COST_USD,
  registerSizeMm,
} from "@/systems/hvac/catalog";
import {
  isHvacDuct,
  isHvacEquipment,
  isHvacRegister,
  isHvacThermostat,
  type HvacDuctElement,
  type HvacEquipmentElement,
  type HvacRegisterElement,
} from "@/systems/hvac/elements";
import { polylineLength } from "@/core/geometry/points";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function ductKey(d: HvacDuctElement): string {
  const size =
    d.shape === "rectangular" && d.sizeMm
      ? `${d.sizeMm[0]}x${d.sizeMm[1]}`
      : `${d.diameterMm ?? 0}mm`;
  return `${d.ductType}.${d.shape}.${size}.${d.material}`;
}

function ductLabel(d: HvacDuctElement): string {
  const size =
    d.shape === "rectangular" && d.sizeMm
      ? `${d.sizeMm[0]} × ${d.sizeMm[1]} mm`
      : `${d.diameterMm ?? 0} mm round`;
  return `${DUCT_TYPE_LABELS[d.ductType]}, ${size}, ${DUCT_MATERIAL_LABELS[d.material]}`;
}

function registerKey(r: HvacRegisterElement): string {
  const [w, d] = registerSizeMm(r);
  return `${r.registerType}.${w}x${d}`;
}

export function hvacQuantities(model: HouseModel): QuantityLine[] {
  const lines: QuantityLine[] = [];
  const ducts = Object.values(model.elements).filter(isHvacDuct);
  const ductGroups = new Map<string, HvacDuctElement[]>();
  for (const d of ducts) {
    const k = ductKey(d);
    addToGroup(ductGroups, k, d);
  }
  for (const group of ductGroups.values()) {
    const sample = group[0]!;
    const metres = group.reduce((s, d) => s + mmToM(polylineLength(d.points)), 0);
    lines.push({
      id: `hvac.qty.duct.${ductKey(sample)}`,
      systemId: "hvac",
      kind: "hvac.duct",
      label: ductLabel(sample),
      quantity: round2(metres),
      unit: "m",
      unitCostUsd: UNIT_COST_USD.ductM[sample.material],
      elementIds: group.map((d) => d.id),
    });
  }

  const registers = Object.values(model.elements).filter(isHvacRegister);
  const regGroups = new Map<string, HvacRegisterElement[]>();
  for (const r of registers) {
    const k = registerKey(r);
    addToGroup(regGroups, k, r);
  }
  for (const group of regGroups.values()) {
    const sample = group[0]!;
    const [w, d] = registerSizeMm(sample);
    lines.push({
      id: `hvac.qty.register.${registerKey(sample)}`,
      systemId: "hvac",
      kind: "hvac.register",
      label: `${REGISTER_LABELS[sample.registerType]} ${w} × ${d} mm`,
      quantity: group.length,
      unit: "ea",
      unitCostUsd: UNIT_COST_USD.register,
      elementIds: group.map((r) => r.id),
    });
  }

  const equipment = Object.values(model.elements).filter(isHvacEquipment);
  const eqGroups = new Map<string, HvacEquipmentElement[]>();
  for (const e of equipment) {
    addToGroup(eqGroups, e.equipmentType, e);
  }
  for (const group of eqGroups.values()) {
    const sample = group[0]!;
    lines.push({
      id: `hvac.qty.equipment.${sample.equipmentType}`,
      systemId: "hvac",
      kind: "hvac.equipment",
      label: EQUIPMENT_LABELS[sample.equipmentType] ?? sample.equipmentType,
      quantity: group.length,
      unit: "ea",
      unitCostUsd: UNIT_COST_USD.equipment[sample.equipmentType] ?? 0,
      elementIds: group.map((e) => e.id),
    });
  }

  const stats = Object.values(model.elements).filter(isHvacThermostat);
  if (stats.length) {
    lines.push({
      id: "hvac.qty.thermostat",
      systemId: "hvac",
      kind: "hvac.thermostat",
      label: "Thermostat",
      quantity: stats.length,
      unit: "ea",
      unitCostUsd: UNIT_COST_USD.thermostat,
      elementIds: stats.map((s) => s.id),
    });
  }

  const branches = ducts.filter((d) => d.ductType === "supply-branch" || d.points.length >= 3);
  const fittings = branches.length * 2 + ducts.filter((d) => d.ductType !== "supply-branch").length;
  if (fittings > 0) {
    lines.push({
      id: "hvac.qty.fittings",
      systemId: "hvac",
      kind: "hvac.duct",
      label: "Boots and fittings (estimated)",
      quantity: fittings,
      unit: "ea",
      unitCostUsd: UNIT_COST_USD.fitting,
      elementIds: ducts.map((d) => d.id),
    });
  }

  return lines;
}
