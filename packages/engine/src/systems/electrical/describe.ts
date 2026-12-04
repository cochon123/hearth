import { z } from "zod";
import { Point2Schema } from "@/core/model/schema";
import type { CommandDescriptor } from "@/systems/domain";
import { CABLE_TYPES, CIRCUIT_PROTECTIONS, ELECTRICAL_DEVICE_TYPES } from "./elements";
const Point = Point2Schema;

export function describeElectricalCommands(): CommandDescriptor[] {
  return [
    {
      type: "electrical.addPanel",
      summary: "Place an electrical panel on a level. Main service size is one of 100, 150, or 200 A.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        position: Point,
        wallId: z.string().optional(),
        offsetMm: z.number().optional(),
        mainAmps: z.number().optional(),
        spaces: z.number().optional(),
        name: z.string().optional(),
      }),
      example: {
        levelId: "lvl_ground",
        position: { x: 11000, y: 1800 },
        name: "Main panel",
      },
    },
    {
      type: "electrical.addDevice",
      summary: "Place a receptacle, switch, light, or other electrical device.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        deviceType: z.enum(ELECTRICAL_DEVICE_TYPES),
        position: Point,
        wallId: z.string().optional(),
        offsetMm: z.number().optional(),
        mountHeightMm: z.number().optional(),
        circuitId: z.string().optional(),
        wattsOrVa: z.number().optional(),
        roomId: z.string().optional(),
        wallSide: z.union([z.literal(-1), z.literal(1)]).optional(),
        controlledByIds: z.array(z.string()).describe("On a switch, the IDs of the lights it controls").optional(),
        label: z.string().optional(),
      }),
      example: {
        levelId: "lvl_ground",
        deviceType: "receptacle",
        position: { x: 2000, y: 1800 },
        label: "Kitchen receptacle",
      },
    },
    {
      type: "electrical.addCircuit",
      summary: "Add a circuit to a panel. Breaker is one of 15, 20, 30, 40, or 50 A; wire gauge one of 14, 12, 10, 8, or 6 AWG.",
      payloadSchema: z.object({
        id: z.string().optional(),
        panelId: z.string(),
        breakerAmps: z.number().optional(),
        poles: z.union([z.literal(1), z.literal(2)]).optional(),
        wireGauge: z.number().optional(),
        protection: z.enum(CIRCUIT_PROTECTIONS).optional(),
        label: z.string().optional(),
        slot: z.number().optional(),
      }),
      example: { panelId: "elpanel_main", breakerAmps: 20, label: "Kitchen" },
    },
    {
      type: "electrical.addWireRun",
      summary: "Draw a cable run polyline. Gauge is one of 14, 12, 10, 8, or 6 AWG.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        points: z.array(Point).min(2),
        circuitId: z.string().optional(),
        gauge: z.number().optional(),
        cableType: z.enum(CABLE_TYPES).optional(),
        fromId: z.string().optional(),
        toId: z.string().optional(),
      }),
      example: {
        levelId: "lvl_ground",
        points: [
          { x: 2000, y: 1800 },
          { x: 4000, y: 1800 },
        ],
      },
    },
    {
      type: "electrical.assignDevices",
      summary: "Assign devices to a circuit.",
      payloadSchema: z.object({
        circuitId: z.string(),
        deviceIds: z.array(z.string()).min(1),
      }),
      example: { circuitId: "elcirc_kitchen", deviceIds: ["eldev_rec_1"] },
    },
    {
      type: "electrical.autoPlace",
      summary: "Auto-place receptacles on a level or in a room.",
      payloadSchema: z.object({ levelId: z.string(), roomId: z.string().optional() }),
      example: { levelId: "lvl_ground" },
    },
    {
      type: "electrical.autoCircuit",
      summary: "Assign uncircuited devices on a panel.",
      payloadSchema: z.object({ panelId: z.string(), levelId: z.string().optional() }),
      example: { panelId: "elpanel_main" },
    },
    {
      type: "electrical.autoWire",
      summary: "Route cable for one circuit.",
      payloadSchema: z.object({ circuitId: z.string() }),
      example: { circuitId: "elcirc_kitchen" },
    },
    {
      type: "electrical.autoWireAll",
      summary: "Route cable for every circuit on a panel.",
      payloadSchema: z.object({ panelId: z.string().optional() }),
      example: {},
    },
    {
      type: "electrical.rerouteWire",
      summary:
        "Relay a cable through walls and ceilings the way an electrician would: indoors, around stair and lift openings and posts, still visiting every device it feeds.",
      payloadSchema: z.object({ id: z.string() }),
      example: { id: "elwire_1" },
    },
    {
      type: "electrical.seed",
      summary: "Add a complete sample electrical system on top of the house: dozens of new elements. Only when the person asks for a starting electrical layout; never to look at or list what is already there.",
      payloadSchema: z.object({}),
      example: {},
    },
  ];
}
