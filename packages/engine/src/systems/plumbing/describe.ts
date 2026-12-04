import { z } from "zod";
import { Point2Schema } from "@/core/model/schema";
import type { CommandDescriptor } from "@/systems/domain";
import { FIXTURE_TYPES, HEATER_FUELS, HEATER_VENTS, PIPE_MATERIALS, RUN_TYPES } from "./catalog";

const Point = Point2Schema;

export function describePlumbingCommands(): CommandDescriptor[] {
  return [
    {
      type: "plumbing.addFixture",
      summary:
        "Place a plumbing fixture. position is millimetres in level coordinates; rotation is the way it faces, away from its wall (0 = +x, 90 = +y). Every house with water also needs a water-service (where the main enters: meter and shutoff, against an outside wall of the lowest floor) and a sewer-connection (just outside the wall nearest the street on the lowest floor, where the building drain leaves). A dishwasher drains through the kitchen sink beside it; a floor drain needs cold water for its trap primer.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        fixtureType: z.enum(FIXTURE_TYPES),
        position: Point,
        rotation: z.number().optional(),
        wallId: z.string().optional(),
        offsetMm: z.number().optional(),
        name: z.string().optional(),
        hot: z.boolean().optional(),
        cold: z.boolean().optional(),
        fuel: z.enum(HEATER_FUELS).optional().describe("Water heaters: electric (default), heat-pump (needs about 20 m³ of room air and a condensate drain), or gas."),
        venting: z.enum(HEATER_VENTS).optional().describe("Gas water heaters: direct-vent (default; against an outside wall, allowed in closets and baths), power-vent (to an outside wall within 9 m, needs a large room or outside air), atmospheric (flue up through the roof)."),
      }),
      example: {
        levelId: "lvl_ground",
        fixtureType: "toilet",
        position: { x: 3500, y: 7200 },
        name: "Powder toilet",
      },
    },
    {
      type: "plumbing.addRun",
      summary:
        "Draw one pipe by hand. points are millimetres, in flow order: a drain from its trap toward the stack, a supply from the heater or main toward the tap, a vent from the trap toward the stack. A pipe joins another where it ends on that pipe's line. Drains of 65 mm and under fall at least 2%, larger at least 1%. Prefer the connect and supply commands, which lay, vent and size the whole system.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        runType: z.enum(RUN_TYPES),
        points: z.array(Point).min(2),
        diameterMm: z.number().positive().optional(),
        material: z.enum(PIPE_MATERIALS).optional(),
        fromId: z.string().optional(),
        toId: z.string().optional(),
        slopePercent: z.number().optional(),
        name: z.string().optional(),
        elevationMm: z.number().optional(),
      }),
      example: {
        levelId: "lvl_ground",
        runType: "drain",
        points: [
          { x: 3500, y: 7200 },
          { x: 4000, y: 7200 },
          { x: 4000, y: 7400 },
        ],
        diameterMm: 75,
        material: "PVC",
        slopePercent: 2,
      },
    },
    {
      type: "plumbing.addStack",
      summary:
        "Place a soil and vent stack. It runs from the building drain under the lowest floor up through every floor above it to the roof (replicate, default true), and snaps into the nearest wall that lines up on all of them (snapToWall, default true). Put it in the wet wall shared by the bathrooms, kitchen and laundry stacked above each other.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        position: Point,
        diameterMm: z.number().positive().optional(),
        servesLevelIds: z.array(z.string()).optional(),
        replicate: z.boolean().optional(),
        snapToWall: z.boolean().optional(),
        name: z.string().optional(),
      }),
      example: {
        levelId: "lvl_ground",
        position: { x: 4000, y: 7400 },
        diameterMm: 100,
        replicate: true,
      },
    },
    {
      type: "plumbing.addBathroomGroup",
      summary: "Place a toilet, lavatory, and shower in a wet-wall layout around origin, snapping to the nearest wall.",
      payloadSchema: z.object({
        levelId: z.string(),
        origin: Point,
        rotation: z.number().optional(),
        wallId: z.string().optional(),
        offsetMm: z.number().optional(),
      }),
      example: { levelId: "lvl_level1", origin: { x: 4500, y: 7400 } },
    },
    {
      type: "plumbing.connectFixtureToStack",
      summary: "Drain one fixture into a stack: into the nearest branch already falling to it, else straight to the stack, then vent it and size the pipes.",
      payloadSchema: z.object({ fixtureId: z.string(), stackId: z.string() }),
      example: { fixtureId: "plumb_gf_toilet", stackId: "plumb_stack_gf" },
    },
    {
      type: "plumbing.supplyFromHeater",
      summary: "Run the cold main from the water service to the heater, then hot and cold PEX from the heater's manifolds to the given fixtures, with risers to other floors, sized for their load.",
      payloadSchema: z.object({
        heaterId: z.string(),
        fixtureIds: z.array(z.string()),
      }),
      example: { heaterId: "plumb_gf_wh", fixtureIds: ["plumb_gf_sink"] },
    },
    {
      type: "plumbing.connectAllToNearestStack",
      summary:
        "Lay the whole drain-waste-vent system: branches from every trap to its nearest stack (sharing pipe where fixtures line up), vents for traps too far from a stack, the building drain from each stack foot to the sewer connection, and every pipe sized for its load. Safe to run again; it only adds what is missing.",
      payloadSchema: z.object({ levelId: z.string().optional() }),
      example: {},
    },
    {
      type: "plumbing.supplyAllFromHeater",
      summary:
        "Lay all the water: the cold main from the water service to the heater, then hot and cold lines to every fixture that needs them (floor-drain trap primers included), risers to other floors, all sized. Replaces lines that start in mid-air. Safe to run again.",
      payloadSchema: z.object({ heaterId: z.string().optional() }),
      example: {},
    },
    {
      type: "plumbing.ventFixture",
      summary: "Run a vent from a fixture's trap up and across to a stack, or into the nearest vent already going there.",
      payloadSchema: z.object({ fixtureId: z.string() }),
      example: { fixtureId: "plumb_gf_sink" },
    },
    {
      type: "plumbing.connectStacksToSewer",
      summary: "Run the building drain from the foot of every stack to the sewer connection, with a cleanout at each stack base.",
      payloadSchema: z.object({}),
      example: {},
    },
    {
      type: "plumbing.resizeStack",
      summary: "Set a stack's diameter on every floor it passes. id may be any of its per-floor elements.",
      payloadSchema: z.object({ id: z.string(), diameterMm: z.number().positive() }),
      example: { id: "plumb_stack_gf", diameterMm: 100 },
    },
    {
      type: "plumbing.reverseRun",
      summary: "Reverse a run polyline and swap fromId/toId.",
      payloadSchema: z.object({ id: z.string() }),
      example: { id: "prun_1" },
    },
    {
      type: "plumbing.straightenRun",
      summary: "Rebuild a run polyline as orthogonal Manhattan segments.",
      payloadSchema: z.object({ id: z.string() }),
      example: { id: "prun_1" },
    },
    {
      type: "plumbing.rerouteRun",
      summary:
        "Relay a pipe between its two ends the way a plumber would: through heated floors and interior walls, never outdoors or across a stair opening, water kept out of cold outside walls.",
      payloadSchema: z.object({ id: z.string() }),
      example: { id: "prun_1" },
    },
  ];
}
