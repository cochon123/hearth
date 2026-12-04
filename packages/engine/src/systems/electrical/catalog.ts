import type {
  CableType,
  ElectricalDeviceType,
  WireGauge,
} from "./elements";

export const HABITABLE_ROOM_TYPES = new Set<string>([
  "living",
  "dining",
  "kitchen",
  "bedroom",
  "office",
  "study",
  "family",
  "other",
]);

export const BATH_ROOM_TYPES = new Set<string>(["bathroom", "powder"]);

export const RECEPTACLE_TYPES = new Set<ElectricalDeviceType>([
  "receptacle",
  "gfci-receptacle",
  "receptacle-20a",
  "usb-receptacle",
]);

export const SWITCH_TYPES = new Set<ElectricalDeviceType>([
  "switch",
  "three-way-switch",
  "dimmer",
]);

export const LIGHTING_TYPES = new Set<ElectricalDeviceType>([
  "ceiling-light",
  "recessed-light",
  "pendant",
  "wall-sconce",
  "fan",
  "exterior-light",
]);

export const LIFE_SAFETY_TYPES = new Set<ElectricalDeviceType>([
  "smoke-detector",
  "co-detector",
]);

export const CEILING_TYPES = new Set<ElectricalDeviceType>([
  "ceiling-light",
  "recessed-light",
  "pendant",
  "fan",
  "smoke-detector",
  "co-detector",
]);

export const WALL_HOSTED_TYPES = new Set<ElectricalDeviceType>([
  "receptacle",
  "gfci-receptacle",
  "receptacle-20a",
  "usb-receptacle",
  "switch",
  "three-way-switch",
  "dimmer",
  "wall-sconce",
  "doorbell",
  "thermostat",
  "exterior-light",
  "range-outlet",
  "dryer-outlet",
  "ev-charger",
  "disconnect",
]);

/** NEC 210.52: no wall point more than 1.8 m from a receptacle. */
export const RECEPTACLE_MAX_FROM_POINT_MM = 1800;
/** Wall spaces shorter than 600 mm do not require a receptacle. */
export const MIN_WALL_SPACE_MM = 600;
/** Kitchen counter GFCI spacing. */
export const KITCHEN_COUNTER_SPACING_MM = 1200;
export const SWITCH_NEAR_DOOR_MM = 1500;
export const SINK_GFCI_MM = 900;
export const WALL_SNAP_MM = 400;
export const CENTROID_SNAP_MM = 300;
export const DEVICE_SNAP_MM = 280;
/** Panel centre above finished floor — matches the 3D body. */
export const PANEL_MOUNT_HEIGHT_MM = 1100;
/** Horizontal cable sits this far below the finished ceiling (joist space). */
export const CABLE_CEILING_OFFSET_MM = 80;
export const GENERAL_CIRCUIT_MAX_DEVICES = 10;
/** 80 % of 15 A × 120 V. */
export const GENERAL_CIRCUIT_MAX_VA = 1440;
const VOLTAGE_1P = 120;
const VOLTAGE_2P = 240;

type DeviceGroupId =
  | "receptacles"
  | "switching"
  | "lighting"
  | "life-safety"
  | "appliances";

interface DeviceSpec {
  type: ElectricalDeviceType;
  label: string;
  group: DeviceGroupId;
  specs: string;
  wattsOrVa: number;
  /** Finished-floor height, or `"ceiling"` resolved from the level. */
  mountHeightMm: number | "ceiling";
  wallHosted: boolean;
  unitCostUsd: number;
}

export const DEVICE_SPECS: Record<ElectricalDeviceType, DeviceSpec> = {
  receptacle: {
    type: "receptacle",
    label: "Duplex receptacle",
    group: "receptacles",
    specs: "15 A duplex · 300 mm AFF",
    wattsOrVa: 180,
    mountHeightMm: 300,
    wallHosted: true,
    unitCostUsd: 4.5,
  },
  "gfci-receptacle": {
    type: "gfci-receptacle",
    label: "GFCI receptacle",
    group: "receptacles",
    specs: "15 A GFCI · 450 mm AFF",
    wattsOrVa: 180,
    mountHeightMm: 450,
    wallHosted: true,
    unitCostUsd: 18,
  },
  "receptacle-20a": {
    type: "receptacle-20a",
    label: "20 A receptacle",
    group: "receptacles",
    specs: "20 A duplex · 300 mm AFF",
    wattsOrVa: 360,
    mountHeightMm: 300,
    wallHosted: true,
    unitCostUsd: 8,
  },
  "usb-receptacle": {
    type: "usb-receptacle",
    label: "USB receptacle",
    group: "receptacles",
    specs: "15 A duplex + USB · 300 mm AFF",
    wattsOrVa: 120,
    mountHeightMm: 300,
    wallHosted: true,
    unitCostUsd: 22,
  },
  switch: {
    type: "switch",
    label: "Single-pole switch",
    group: "switching",
    specs: "Single pole · 1 200 mm AFF",
    wattsOrVa: 0,
    mountHeightMm: 1200,
    wallHosted: true,
    unitCostUsd: 3.5,
  },
  "three-way-switch": {
    type: "three-way-switch",
    label: "Three-way switch",
    group: "switching",
    specs: "3-way · 1 200 mm AFF",
    wattsOrVa: 0,
    mountHeightMm: 1200,
    wallHosted: true,
    unitCostUsd: 8,
  },
  dimmer: {
    type: "dimmer",
    label: "Dimmer",
    group: "switching",
    specs: "Incandescent/LED dimmer · 1 200 mm AFF",
    wattsOrVa: 0,
    mountHeightMm: 1200,
    wallHosted: true,
    unitCostUsd: 22,
  },
  "ceiling-light": {
    type: "ceiling-light",
    label: "Ceiling light",
    group: "lighting",
    specs: "Surface luminaire at ceiling",
    wattsOrVa: 60,
    mountHeightMm: "ceiling",
    wallHosted: false,
    unitCostUsd: 45,
  },
  "recessed-light": {
    type: "recessed-light",
    label: "Recessed light",
    group: "lighting",
    specs: "Downlight at ceiling",
    wattsOrVa: 12,
    mountHeightMm: "ceiling",
    wallHosted: false,
    unitCostUsd: 28,
  },
  pendant: {
    type: "pendant",
    label: "Pendant",
    group: "lighting",
    specs: "Suspended luminaire",
    wattsOrVa: 40,
    mountHeightMm: "ceiling",
    wallHosted: false,
    unitCostUsd: 85,
  },
  "wall-sconce": {
    type: "wall-sconce",
    label: "Wall sconce",
    group: "lighting",
    specs: "Wall luminaire · 1 700 mm AFF",
    wattsOrVa: 40,
    mountHeightMm: 1700,
    wallHosted: true,
    unitCostUsd: 55,
  },
  fan: {
    type: "fan",
    label: "Ceiling fan",
    group: "lighting",
    specs: "Fan + light at ceiling",
    wattsOrVa: 75,
    mountHeightMm: "ceiling",
    wallHosted: false,
    unitCostUsd: 180,
  },
  "smoke-detector": {
    type: "smoke-detector",
    label: "Smoke detector",
    group: "life-safety",
    specs: "Photoelectric, ceiling",
    wattsOrVa: 5,
    mountHeightMm: "ceiling",
    wallHosted: false,
    unitCostUsd: 35,
  },
  "co-detector": {
    type: "co-detector",
    label: "CO detector",
    group: "life-safety",
    specs: "Carbon monoxide, ceiling",
    wattsOrVa: 5,
    mountHeightMm: "ceiling",
    wallHosted: false,
    unitCostUsd: 40,
  },
  doorbell: {
    type: "doorbell",
    label: "Doorbell",
    group: "life-safety",
    specs: "Chime button · 1 200 mm AFF",
    wattsOrVa: 10,
    mountHeightMm: 1200,
    wallHosted: true,
    unitCostUsd: 45,
  },
  thermostat: {
    type: "thermostat",
    label: "Thermostat",
    group: "life-safety",
    specs: "Wall control · 1 500 mm AFF",
    wattsOrVa: 10,
    mountHeightMm: 1500,
    wallHosted: true,
    unitCostUsd: 120,
  },
  "exterior-light": {
    type: "exterior-light",
    label: "Exterior light",
    group: "lighting",
    specs: "Wall lantern · 2 100 mm AFF",
    wattsOrVa: 40,
    mountHeightMm: 2100,
    wallHosted: true,
    unitCostUsd: 65,
  },
  "range-outlet": {
    type: "range-outlet",
    label: "Range outlet",
    group: "appliances",
    specs: "50 A 14-50R · 300 mm AFF",
    wattsOrVa: 12000,
    mountHeightMm: 300,
    wallHosted: true,
    unitCostUsd: 28,
  },
  "dryer-outlet": {
    type: "dryer-outlet",
    label: "Dryer outlet",
    group: "appliances",
    specs: "30 A 14-30R · 300 mm AFF",
    wattsOrVa: 5000,
    mountHeightMm: 300,
    wallHosted: true,
    unitCostUsd: 24,
  },
  "ev-charger": {
    type: "ev-charger",
    label: "EV charger",
    group: "appliances",
    specs: "40–50 A wall unit",
    wattsOrVa: 7200,
    mountHeightMm: 1200,
    wallHosted: true,
    unitCostUsd: 450,
  },
  disconnect: {
    type: "disconnect",
    label: "Disconnect",
    group: "appliances",
    specs: "Fused or non-fused switch",
    wattsOrVa: 0,
    mountHeightMm: 1500,
    wallHosted: true,
    unitCostUsd: 45,
  },
};

export const DEVICE_GROUPS: { id: DeviceGroupId; label: string }[] = [
  { id: "receptacles", label: "Receptacles" },
  { id: "switching", label: "Switching" },
  { id: "lighting", label: "Lighting" },
  { id: "life-safety", label: "Life safety" },
  { id: "appliances", label: "Appliances / heavy loads" },
];

export const CABLE_COST_USD_PER_M: Record<CableType, number> = {
  "NM-B 14/2": 0.85,
  "NM-B 14/3": 1.15,
  "NM-B 12/2": 1.2,
  "NM-B 12/3": 1.8,
  "NM-B 10/2": 2.1,
  "NM-B 10/3": 2.8,
  "NM-B 8/2": 3.4,
  "NM-B 8/3": 4.2,
  "NM-B 6/2": 4.6,
  "NM-B 6/3": 5.5,
};

export const BREAKER_COST_USD: Record<string, number> = {
  "15-1": 8,
  "20-1": 8,
  "30-1": 14,
  "40-1": 18,
  "50-1": 22,
  "15-2": 16,
  "20-2": 16,
  "30-2": 22,
  "40-2": 28,
  "50-2": 32,
};

export const PANEL_COST_USD: Record<number, number> = {
  100: 180,
  150: 220,
  200: 280,
};

export const BOX_COST_USD = 1.25;
export const WIRE_WASTE = 1.1;

export function gaugeForAmps(amps: number): WireGauge {
  if (amps <= 15) return 14;
  if (amps <= 20) return 12;
  if (amps <= 30) return 10;
  if (amps <= 40) return 8;
  return 6;
}

/** Smaller AWG number is thicker. Returns the thinnest allowed gauge. */
export function minGaugeForAmps(amps: number): WireGauge {
  return gaugeForAmps(amps);
}

export function gaugeIsAdequate(wireGauge: number, amps: number): boolean {
  return wireGauge <= minGaugeForAmps(amps);
}

export function cableFor(gauge: WireGauge, poles: 1 | 2): CableType {
  if (poles === 2) {
    if (gauge === 14) return "NM-B 14/3";
    if (gauge === 12) return "NM-B 12/3";
    if (gauge === 10) return "NM-B 10/3";
    if (gauge === 8) return "NM-B 8/3";
    return "NM-B 6/3";
  }
  if (gauge === 14) return "NM-B 14/2";
  if (gauge === 12) return "NM-B 12/2";
  if (gauge === 10) return "NM-B 10/2";
  if (gauge === 8) return "NM-B 8/2";
  return "NM-B 6/2";
}

function circuitCapacityVa(breakerAmps: number, poles: 1 | 2): number {
  const volts = poles === 2 ? VOLTAGE_2P : VOLTAGE_1P;
  return breakerAmps * volts;
}

export function continuousLimitVa(breakerAmps: number, poles: 1 | 2): number {
  return circuitCapacityVa(breakerAmps, poles) * 0.8;
}

export function resolveMountHeight(
  spec: DeviceSpec,
  levelHeightMm: number,
): number {
  return spec.mountHeightMm === "ceiling" ? levelHeightMm : spec.mountHeightMm;
}
