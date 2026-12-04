import { z } from "zod";
import type { Point2 } from "@/core/geometry/points";
import type { BaseElement } from "@/core/model/elements";
import { registerElementSchema } from "@/core/model/schema";

/**
 * Geometry convention for the generic 3D layer:
 * - polylines (`hvac.duct`): `points` + `diameterMm` / `sizeMm` + `elevationMm`
 * - point devices (equipment, registers): `position` + `elevationMm`
 * - wall-hosted (indoor heads, exhaust, thermostats): `wallId` + `offsetMm` (+ `mountHeightMm`)
 */

export const HVAC_EQUIPMENT_TYPES = [
  "air-handler",
  "furnace",
  "heat-pump-outdoor",
  "mini-split-indoor",
  "mini-split-outdoor",
  "erv",
  "exhaust-fan",
  "range-hood",
] as const;
export type HvacEquipmentType = (typeof HVAC_EQUIPMENT_TYPES)[number];

export const HVAC_REGISTER_TYPES = [
  "supply-floor",
  "supply-ceiling",
  "supply-wall",
  "return-wall",
  "return-ceiling",
] as const;
export type HvacRegisterType = (typeof HVAC_REGISTER_TYPES)[number];

export const HVAC_DUCT_TYPES = ["supply-trunk", "supply-branch", "return"] as const;
export type HvacDuctType = (typeof HVAC_DUCT_TYPES)[number];

export const HVAC_DUCT_SHAPES = ["round", "rectangular"] as const;
export type HvacDuctShape = (typeof HVAC_DUCT_SHAPES)[number];

export const HVAC_DUCT_MATERIALS = ["sheet-metal", "flex", "duct-board"] as const;
export type HvacDuctMaterial = (typeof HVAC_DUCT_MATERIALS)[number];

function isOneOf<T extends readonly string[]>(list: T, value: unknown): value is T[number] {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}

const EQUIPMENT_ALIASES: Record<string, HvacEquipmentType> = {
  boiler: "furnace",
  "heat-pump": "heat-pump-outdoor",
  heatpump: "heat-pump-outdoor",
  "outdoor-unit": "heat-pump-outdoor",
  "mini-split": "mini-split-indoor",
  minisplit: "mini-split-indoor",
  "air-conditioner": "heat-pump-outdoor",
  ac: "heat-pump-outdoor",
  fan: "exhaust-fan",
  hood: "range-hood",
};

export function normalizeHvacEquipmentType(value: unknown): HvacEquipmentType {
  if (isOneOf(HVAC_EQUIPMENT_TYPES, value)) return value;
  if (typeof value === "string") {
    const key = value.trim().toLowerCase();
    if (isOneOf(HVAC_EQUIPMENT_TYPES, key)) return key;
    const alias = EQUIPMENT_ALIASES[key];
    if (alias) return alias;
  }
  return "air-handler";
}

export function normalizeHvacRegisterType(value: unknown): HvacRegisterType {
  if (isOneOf(HVAC_REGISTER_TYPES, value)) return value;
  if (typeof value === "string") {
    const key = value.trim().toLowerCase().replace(/[\s_]+/g, "-");
    if (isOneOf(HVAC_REGISTER_TYPES, key)) return key;
    const hasReturn = key.includes("return");
    const hasSupply = key.includes("supply");
    if (key.includes("floor")) return "supply-floor";
    if (key.includes("ceil")) return hasReturn ? "return-ceiling" : "supply-ceiling";
    if (key.includes("wall")) return hasReturn ? "return-wall" : "supply-wall";
    if (hasReturn) return "return-wall";
    if (hasSupply) return "supply-floor";
  }
  return "supply-floor";
}

export function normalizeHvacDuctType(value: unknown): HvacDuctType {
  if (isOneOf(HVAC_DUCT_TYPES, value)) return value;
  if (typeof value === "string") {
    const key = value.trim().toLowerCase().replace(/[\s_]+/g, "-");
    if (isOneOf(HVAC_DUCT_TYPES, key)) return key;
    if (key.includes("trunk")) return "supply-trunk";
    if (key.includes("branch")) return "supply-branch";
    if (key.includes("return")) return "return";
    if (key.includes("supply")) return "supply-branch";
  }
  return "supply-branch";
}

export function normalizeHvacDuctShape(value: unknown): HvacDuctShape {
  if (isOneOf(HVAC_DUCT_SHAPES, value)) return value;
  return "round";
}

export function normalizeHvacDuctMaterial(value: unknown): HvacDuctMaterial {
  if (isOneOf(HVAC_DUCT_MATERIALS, value)) return value;
  return "sheet-metal";
}

export function normalizeElevationMm(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return fallback;
}

const Point2Schema = z.object({ x: z.number(), y: z.number() });

const BaseFields = {
  id: z.string().min(1),
  systemId: z.literal("hvac"),
  levelId: z.string().min(1),
  name: z.string().optional(),
  hostId: z.string().optional(),
  tags: z.array(z.string()).optional(),
};

export interface HvacEquipmentElement extends BaseElement {
  kind: "hvac.equipment";
  systemId: "hvac";
  equipmentType: HvacEquipmentType;
  position: Point2;
  rotation: number;
  capacityKw?: number;
  capacityBtuh?: number;
  cfm?: number;
  wallId?: string;
  offsetMm?: number;
  elevationMm: number;
}

export interface HvacRegisterElement extends BaseElement {
  kind: "hvac.register";
  systemId: "hvac";
  registerType: HvacRegisterType;
  position: Point2;
  sizeMm: [number, number];
  cfmDesign: number;
  roomId?: string;
  elevationMm: number;
}

export interface HvacDuctElement extends BaseElement {
  kind: "hvac.duct";
  systemId: "hvac";
  points: Point2[];
  ductType: HvacDuctType;
  shape: HvacDuctShape;
  diameterMm?: number;
  sizeMm?: [number, number];
  material: HvacDuctMaterial;
  elevationMm: number;
  fromId?: string;
  toId?: string;
}

export interface HvacThermostatElement extends BaseElement {
  kind: "hvac.thermostat";
  systemId: "hvac";
  position: Point2;
  wallId?: string;
  offsetMm?: number;
  zoneId?: string;
  mountHeightMm: number;
}

export interface HvacZoneElement extends BaseElement {
  kind: "hvac.zone";
  systemId: "hvac";
  name: string;
  roomIds: string[];
  equipmentId?: string;
}

declare module "@/core/model/elements" {
  interface ElementKindMap {
    "hvac.equipment": HvacEquipmentElement;
    "hvac.register": HvacRegisterElement;
    "hvac.duct": HvacDuctElement;
    "hvac.thermostat": HvacThermostatElement;
    "hvac.zone": HvacZoneElement;
  }
}

const HvacEquipmentSchema = z.object({
  ...BaseFields,
  kind: z.literal("hvac.equipment"),
  equipmentType: z.preprocess(
    (v) => normalizeHvacEquipmentType(v),
    z.enum(HVAC_EQUIPMENT_TYPES),
  ),
  position: Point2Schema,
  rotation: z.preprocess((v) => (typeof v === "number" && Number.isFinite(v) ? v : 0), z.number()),
  capacityKw: z.number().nonnegative().optional(),
  capacityBtuh: z.number().nonnegative().optional(),
  cfm: z.number().nonnegative().optional(),
  wallId: z.string().optional(),
  offsetMm: z.number().optional(),
  elevationMm: z.preprocess((v) => normalizeElevationMm(v, 0), z.number()),
});

const HvacRegisterSchema = z.object({
  ...BaseFields,
  kind: z.literal("hvac.register"),
  registerType: z.preprocess(
    (v) => normalizeHvacRegisterType(v),
    z.enum(HVAC_REGISTER_TYPES),
  ),
  position: Point2Schema,
  sizeMm: z.tuple([z.number().positive(), z.number().positive()]).catch([300, 100]),
  cfmDesign: z.preprocess((v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 100), z.number().nonnegative()),
  roomId: z.string().optional(),
  elevationMm: z.preprocess((v) => normalizeElevationMm(v, 0), z.number()),
});

const HvacDuctSchema = z.object({
  ...BaseFields,
  kind: z.literal("hvac.duct"),
  points: z.array(Point2Schema).min(2),
  ductType: z.preprocess((v) => normalizeHvacDuctType(v), z.enum(HVAC_DUCT_TYPES)),
  shape: z.preprocess((v) => normalizeHvacDuctShape(v), z.enum(HVAC_DUCT_SHAPES)),
  diameterMm: z.number().positive().optional(),
  sizeMm: z.tuple([z.number().positive(), z.number().positive()]).optional(),
  material: z.preprocess(
    (v) => normalizeHvacDuctMaterial(v ?? "sheet-metal"),
    z.enum(HVAC_DUCT_MATERIALS),
  ),
  elevationMm: z.preprocess((v) => normalizeElevationMm(v, 0), z.number()),
  fromId: z.string().optional(),
  toId: z.string().optional(),
});

const HvacThermostatSchema = z.object({
  ...BaseFields,
  kind: z.literal("hvac.thermostat"),
  position: Point2Schema,
  wallId: z.string().optional(),
  offsetMm: z.number().optional(),
  zoneId: z.string().optional(),
  mountHeightMm: z.preprocess(
    (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 1500),
    z.number().nonnegative(),
  ),
});

const HvacZoneSchema = z.object({
  ...BaseFields,
  kind: z.literal("hvac.zone"),
  name: z.string().min(1),
  roomIds: z.array(z.string()),
  equipmentId: z.string().optional(),
});

registerElementSchema("hvac.equipment", HvacEquipmentSchema);
registerElementSchema("hvac.register", HvacRegisterSchema);
registerElementSchema("hvac.duct", HvacDuctSchema);
registerElementSchema("hvac.thermostat", HvacThermostatSchema);
registerElementSchema("hvac.zone", HvacZoneSchema);

export function isHvacEquipment(el: { kind: string }): el is HvacEquipmentElement {
  return el.kind === "hvac.equipment";
}

export function isHvacRegister(el: { kind: string }): el is HvacRegisterElement {
  return el.kind === "hvac.register";
}

export function isHvacDuct(el: { kind: string }): el is HvacDuctElement {
  return el.kind === "hvac.duct";
}

export function isHvacThermostat(el: { kind: string }): el is HvacThermostatElement {
  return el.kind === "hvac.thermostat";
}

export function isHvacZone(el: { kind: string }): el is HvacZoneElement {
  return el.kind === "hvac.zone";
}

export function isSupplyRegister(el: HvacRegisterElement): boolean {
  return el.registerType.startsWith("supply-");
}

export function isReturnRegister(el: HvacRegisterElement): boolean {
  return el.registerType.startsWith("return-");
}
