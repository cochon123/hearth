import type { ClimatePreset } from "@/core/model/settings";
import type { IssueSeverity } from "@/core/validation/types";
import type { ServicePlane, ServiceZone } from "./space";

/** What a run carries decides where it may go. */
export type ServiceTrade = "power" | "water" | "drain" | "vent" | "duct";

export const TRADE_PLANE: Record<ServiceTrade, ServicePlane> = {
  power: "ceiling",
  vent: "ceiling",
  duct: "ceiling",
  water: "floor",
  drain: "floor",
};

/**
 * Depth of the floor framing between storeys (a 302 mm I-joist). A duct
 * deeper than this needs a dropped ceiling; a drain has to fall inside it.
 */
export const FRAMING_DEPTH_MM = 300;

/** Plan length a run may spend reaching an element that sits in a wall or just outside. */
export const TERMINAL_STUB_MM = 600;
/** Hose bibs, outdoor units and lights legitimately pass through the outside wall. */
export const EXIT_STUB_MM = 1500;

/** Rooms where a boxed-down ceiling for a large duct is ordinary. */
const BULKHEAD_ROOMS = new Set(["hall", "closet", "laundry", "garage", "pantry", "stair", "lobby"]);

export type RouteFlagKind =
  | "outside"
  | "opening"
  | "freeze"
  | "duct-envelope"
  | "duct-unheated"
  | "bulkhead";

export interface TradeContext {
  climate: ClimatePreset;
  /** Pipe diameter or duct depth, millimetres. */
  depthMm: number;
  /** True when a storey sits above, so the ceiling framing limits depth. */
  framedCeiling: boolean;
}

export interface ZoneRule {
  /** Relative cost per millimetre; null means the trade may not run here. */
  cost: number | null;
  flag?: RouteFlagKind;
}

function freezeRule(climate: ClimatePreset): ZoneRule {
  if (climate === "cold") return { cost: null, flag: "freeze" };
  if (climate === "mixed") return { cost: 6, flag: "freeze" };
  return { cost: 1.2 };
}

export function ductNeedsBulkhead(ctx: TradeContext): boolean {
  return ctx.framedCeiling && ctx.depthMm > FRAMING_DEPTH_MM - 25;
}

export function zoneRule(trade: ServiceTrade, zone: ServiceZone, ctx: TradeContext): ZoneRule {
  switch (zone.kind) {
    case "outside":
      return { cost: null, flag: "outside" };
    case "opening":
      return { cost: null, flag: "opening" };
    case "structure":
      // Nothing goes through a post. A beam can take a designed opening, so
      // cross one only when there is no way around; the 3D coordination
      // check reports the crossing.
      return { cost: zone.post ? null : 10 };
    case "wall": {
      if (!zone.external) {
        // A duct deeper than the framing is wider than the partition it follows.
        if (trade === "duct" && ductNeedsBulkhead(ctx) && zone.beside && !BULKHEAD_ROOMS.has(zone.beside.roomType)) {
          return { cost: 3, flag: "bulkhead" };
        }
        return { cost: 1 };
      }
      if (trade === "power") return { cost: 1 };
      if (trade === "vent") return { cost: 1.3 };
      if (trade === "drain") return { cost: 2 };
      if (trade === "water") return freezeRule(ctx.climate);
      return { cost: null, flag: "duct-envelope" };
    }
    case "room": {
      if (!zone.heated) {
        if (trade === "water") return freezeRule(ctx.climate);
        if (trade === "duct") return { cost: 8, flag: "duct-unheated" };
        if (trade === "drain") return { cost: 1.5 };
        return { cost: 1 };
      }
      if (trade === "duct" && ductNeedsBulkhead(ctx) && !BULKHEAD_ROOMS.has(zone.room.roomType)) {
        return { cost: 3, flag: "bulkhead" };
      }
      return { cost: 1 };
    }
  }
}

export function flagSeverity(kind: RouteFlagKind, climate: ClimatePreset): IssueSeverity {
  switch (kind) {
    case "outside":
    case "opening":
    case "duct-envelope":
      return "error";
    case "freeze":
      return climate === "cold" ? "error" : "warning";
    case "duct-unheated":
    case "bulkhead":
      return "warning";
  }
}
