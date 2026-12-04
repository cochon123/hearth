import { z } from "zod";
import type { CommandDescriptor } from "@/systems/domain";

export function describeHvacCommands(): CommandDescriptor[] {
  return [
    {
      type: "hvac.addEquipment",
      summary:
        "Place HVAC equipment. Equipment type is one of air-handler, furnace, heat-pump-outdoor, mini-split-indoor, mini-split-outdoor, erv, exhaust-fan, range-hood.",
      payloadSchema: z.object({
        levelId: z.string(),
        equipmentType: z.string(),
        position: z.object({ x: z.number(), y: z.number() }),
      }),
      example: {
        levelId: "lvl_ground",
        equipmentType: "air-handler",
        position: { x: 10500, y: 7200 },
      },
    },
    {
      type: "hvac.addRegister",
      summary:
        "Place a supply or return register. Register type is one of supply-floor, supply-ceiling, supply-wall, return-wall, return-ceiling.",
      payloadSchema: z.object({
        levelId: z.string(),
        registerType: z.string(),
        position: z.object({ x: z.number(), y: z.number() }),
      }),
      example: {
        levelId: "lvl_ground",
        registerType: "supply-floor",
        position: { x: 2000, y: 1800 },
      },
    },
    {
      type: "hvac.addDuct",
      summary:
        "Draw a duct polyline. Duct type is one of supply-trunk, supply-branch, return.",
      payloadSchema: z.object({
        levelId: z.string(),
        points: z.array(z.object({ x: z.number(), y: z.number() })).min(2),
        ductType: z.string(),
      }),
      example: {
        levelId: "lvl_ground",
        points: [
          { x: 1000, y: 1000 },
          { x: 4000, y: 1000 },
        ],
        ductType: "supply-trunk",
      },
    },
    {
      type: "hvac.autoRegisters",
      summary: "Auto-place supply and return registers on a level from the load calculation.",
      payloadSchema: z.object({ levelId: z.string(), climate: z.string().optional() }),
      example: { levelId: "lvl_ground", climate: "mixed" },
    },
    {
      type: "hvac.autoDuct",
      summary: "Auto-route orthogonal trunks and L-shaped branches from an air handler.",
      payloadSchema: z.object({ levelId: z.string(), equipmentId: z.string() }),
      example: { levelId: "lvl_ground", equipmentId: "hvac_eq_ah" },
    },
    {
      type: "hvac.autoZone",
      summary: "Create one zone per level, splitting a large primary suite when present.",
      payloadSchema: z.object({}),
      example: {},
    },
    {
      type: "hvac.addThermostat",
      summary: "Place a thermostat for a zone.",
      payloadSchema: z.object({
        levelId: z.string(),
        position: z.object({ x: z.number(), y: z.number() }),
        zoneId: z.string().optional(),
      }),
      example: { levelId: "lvl_ground", position: { x: 3000, y: 2500 } },
    },
    {
      type: "hvac.balanceRegister",
      summary: "Rebalance a supply register to its room design airflow.",
      payloadSchema: z.object({ id: z.string(), climate: z.string().optional() }),
      example: { id: "hvac_reg_1" },
    },
    {
      type: "hvac.autoSizeDuct",
      summary: "Resize a duct to its downstream design airflow.",
      payloadSchema: z.object({ id: z.string() }),
      example: { id: "hvac_duct_1" },
    },
    {
      type: "hvac.rerouteDuct",
      summary:
        "Relay a duct between its two ends through heated ceilings, preferring halls where a boxed-down ceiling is ordinary, clear of outside walls, openings, posts and other ducts.",
      payloadSchema: z.object({ id: z.string() }),
      example: { id: "hvac_duct_1" },
    },
    {
      type: "hvac.seed",
      summary: "Add a complete sample heating and cooling system on top of the house: dozens of new elements. Only when the person asks for a starting heating and cooling layout; never to look at or list what is already there.",
      payloadSchema: z.object({}),
      example: {},
    },
  ];
}
