import { z } from "zod";
import type { BaseElement } from "@/core/model/elements";
import type { HouseElement } from "@/core/model/elements";
import type { Point2 } from "@/core/geometry/points";
import { Point2Schema, registerElementSchema } from "@/core/model/schema";

export const ELECTRICAL_DEVICE_TYPES = [
  "receptacle",
  "gfci-receptacle",
  "receptacle-20a",
  "usb-receptacle",
  "switch",
  "three-way-switch",
  "dimmer",
  "ceiling-light",
  "recessed-light",
  "pendant",
  "wall-sconce",
  "fan",
  "smoke-detector",
  "co-detector",
  "doorbell",
  "thermostat",
  "exterior-light",
  "range-outlet",
  "dryer-outlet",
  "ev-charger",
  "disconnect",
] as const;

export type ElectricalDeviceType = (typeof ELECTRICAL_DEVICE_TYPES)[number];

export const CIRCUIT_PROTECTIONS = ["none", "gfci", "afci", "dual"] as const;
export type CircuitProtection = (typeof CIRCUIT_PROTECTIONS)[number];

export const CABLE_TYPES = [
  "NM-B 14/2",
  "NM-B 14/3",
  "NM-B 12/2",
  "NM-B 12/3",
  "NM-B 10/2",
  "NM-B 10/3",
  "NM-B 8/2",
  "NM-B 8/3",
  "NM-B 6/2",
  "NM-B 6/3",
] as const;
export type CableType = (typeof CABLE_TYPES)[number];

export const BREAKER_AMPS = [15, 20, 30, 40, 50] as const;
export type BreakerAmps = (typeof BREAKER_AMPS)[number];

export const WIRE_GAUGES = [14, 12, 10, 8, 6] as const;
export type WireGauge = (typeof WIRE_GAUGES)[number];

export const MAIN_AMPS = [100, 150, 200] as const;
export type MainAmps = (typeof MAIN_AMPS)[number];

export function normalizeMainAmps(value: unknown): MainAmps {
  const n = typeof value === "string" ? Number(value) : value;
  if (n === 100 || n === 150 || n === 200) return n;
  if (typeof n !== "number" || !Number.isFinite(n)) return 200;
  let best: MainAmps = 200;
  let bestDist = Math.abs(200 - (n as number));
  for (const a of MAIN_AMPS) {
    const d = Math.abs(a - (n as number));
    if (d < bestDist) {
      bestDist = d;
      best = a;
    }
  }
  return best;
}

export function normalizeBreakerAmps(value: unknown): BreakerAmps {
  const n = typeof value === "string" ? Number(value) : value;
  if (n === 15 || n === 20 || n === 30 || n === 40 || n === 50) return n as BreakerAmps;
  if (typeof n !== "number" || !Number.isFinite(n)) return 20;
  const allowed = BREAKER_AMPS as readonly number[];
  let best = 20;
  let bestDist = Math.abs(20 - n);
  for (const a of allowed) {
    const d = Math.abs(a - n);
    if (d < bestDist) {
      bestDist = d;
      best = a;
    }
  }
  return best as BreakerAmps;
}

export function normalizeWireGauge(value: unknown): WireGauge {
  const n = typeof value === "string" ? Number(value) : value;
  if (n === 14 || n === 12 || n === 10 || n === 8 || n === 6) return n as WireGauge;
  if (typeof n !== "number" || !Number.isFinite(n)) return 12;
  return 12;
}

export function normalizePoles(value: unknown): 1 | 2 {
  return value === 2 ? 2 : 1;
}

export function normalizePanelSpaces(value: unknown): number {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n === "number" && Number.isFinite(n) && n > 0) return Math.round(n);
  return 40;
}

export interface ElectricalPanelElement extends BaseElement {
  kind: "electrical.panel";
  systemId: "electrical";
  position: Point2;
  wallId?: string;
  offsetMm?: number;
  mainAmps: MainAmps;
  spaces: number;
  name: string;
}

export interface ElectricalCircuitElement extends BaseElement {
  kind: "electrical.circuit";
  systemId: "electrical";
  panelId: string;
  breakerAmps: BreakerAmps;
  poles: 1 | 2;
  wireGauge: WireGauge;
  protection: CircuitProtection;
  label: string;
  slot: number;
}

export interface ElectricalDeviceElement extends BaseElement {
  kind: "electrical.device";
  systemId: "electrical";
  deviceType: ElectricalDeviceType;
  position: Point2;
  wallId?: string;
  offsetMm?: number;
  mountHeightMm: number;
  circuitId?: string;
  wattsOrVa: number;
  /** Room served by this fitting; independent of its host wall. */
  roomId?: string;
  /** Wall normal sign, measured from wall a → b. */
  wallSide?: -1 | 1;
  /** On switches: IDs of the lights they control. */
  controlledByIds?: string[];
  label?: string;
}

export interface ElectricalWireRunElement extends BaseElement {
  kind: "electrical.wire-run";
  systemId: "electrical";
  points: Point2[];
  circuitId?: string;
  gauge: WireGauge;
  cableType: CableType;
  fromId?: string;
  toId?: string;
}

declare module "@/core/model/elements" {
  interface ElementKindMap {
    "electrical.panel": ElectricalPanelElement;
    "electrical.circuit": ElectricalCircuitElement;
    "electrical.device": ElectricalDeviceElement;
    "electrical.wire-run": ElectricalWireRunElement;
  }
}

const BaseFields = {
  id: z.string().min(1),
  systemId: z.literal("electrical"),
  levelId: z.string().min(1),
  name: z.string().optional(),
  hostId: z.string().optional(),
  tags: z.array(z.string()).optional(),
};

const DeviceTypeSchema = z.enum(ELECTRICAL_DEVICE_TYPES);
const ProtectionSchema = z.enum(CIRCUIT_PROTECTIONS);
const CableSchema = z.enum(CABLE_TYPES);
const BreakerSchema = z.preprocess(
  (v) => normalizeBreakerAmps(v),
  z.union([z.literal(15), z.literal(20), z.literal(30), z.literal(40), z.literal(50)]),
);
const GaugeSchema = z.preprocess(
  (v) => normalizeWireGauge(v),
  z.union([z.literal(14), z.literal(12), z.literal(10), z.literal(8), z.literal(6)]),
);
const MainAmpsSchema = z.preprocess(
  (v) => normalizeMainAmps(v),
  z.union([z.literal(100), z.literal(150), z.literal(200)]),
);
const PolesSchema = z.preprocess(
  (v) => normalizePoles(v),
  z.union([z.literal(1), z.literal(2)]),
);

registerElementSchema(
  "electrical.panel",
  z.object({
    ...BaseFields,
    kind: z.literal("electrical.panel"),
    position: Point2Schema,
    wallId: z.string().optional(),
    offsetMm: z.number().optional(),
    mainAmps: MainAmpsSchema,
    spaces: z.number().positive().catch(40),
    name: z.string().min(1).catch("Main panel"),
  }),
);

registerElementSchema(
  "electrical.circuit",
  z.object({
    ...BaseFields,
    kind: z.literal("electrical.circuit"),
    panelId: z.string().min(1),
    breakerAmps: BreakerSchema,
    poles: PolesSchema,
    wireGauge: GaugeSchema,
    protection: ProtectionSchema.catch("none"),
    label: z.string().min(1).catch("Circuit"),
    slot: z.number().int().nonnegative().catch(1),
  }),
);

registerElementSchema(
  "electrical.device",
  z.object({
    ...BaseFields,
    kind: z.literal("electrical.device"),
    deviceType: DeviceTypeSchema,
    position: Point2Schema,
    wallId: z.string().optional(),
    offsetMm: z.number().optional(),
    mountHeightMm: z.number().nonnegative().catch(1200),
    circuitId: z.string().optional(),
    wattsOrVa: z.number().nonnegative().catch(0),
    roomId: z.string().optional(),
    wallSide: z.union([z.literal(-1), z.literal(1)]).optional(),
    controlledByIds: z.array(z.string()).optional(),
    label: z.string().optional(),
  }),
);

registerElementSchema(
  "electrical.wire-run",
  z.object({
    ...BaseFields,
    kind: z.literal("electrical.wire-run"),
    points: z.array(Point2Schema).min(2),
    circuitId: z.string().optional(),
    gauge: GaugeSchema,
    cableType: CableSchema,
    fromId: z.string().optional(),
    toId: z.string().optional(),
  }),
);

export function isElectricalPanel(el: HouseElement): el is ElectricalPanelElement {
  return el.kind === "electrical.panel";
}

export function isElectricalCircuit(el: HouseElement): el is ElectricalCircuitElement {
  return el.kind === "electrical.circuit";
}

export function isElectricalDevice(el: HouseElement): el is ElectricalDeviceElement {
  return el.kind === "electrical.device";
}

export function isElectricalWireRun(el: HouseElement): el is ElectricalWireRunElement {
  return el.kind === "electrical.wire-run";
}
