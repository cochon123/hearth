import { z } from "zod";
import { ROOM_TYPES } from "@/core/model/defaults";
import { LintelSchema, Point2Schema } from "@/core/model/schema";
import type { CommandDescriptor } from "@/systems/domain";

const Point = Point2Schema;

const LINTEL_HINT =
  "Header over an opening wider than 1.2 m in a load-bearing wall: material (timber, lvl, steel, concrete), depthMm (span over 10 for timber and concrete, over 12 for LVL, over 20 for steel, span = width + one bearing), bearingMm at least 150 each side.";

export function describeArchitectureCommands(): CommandDescriptor[] {
  return [
    {
      type: "architecture.addWall",
      summary: "Add a wall segment on a level. Coordinates are millimetres, origin top-left, +y down.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        a: Point,
        b: Point,
        thicknessMm: z.number().positive().optional(),
        heightMm: z.number().positive().optional(),
        isLoadBearing: z.boolean().optional(),
        wallRole: z.enum(["external", "internal", "partition"]).optional(),
        name: z.string().optional(),
      }),
      example: {
        levelId: "lvl_ground",
        a: { x: 0, y: 0 },
        b: { x: 4000, y: 0 },
        thicknessMm: 100,
        wallRole: "internal",
        name: "New wall",
      },
    },
    {
      type: "architecture.addDoor",
      summary: "Host a door on an existing wall. offsetMm and widthMm are numeric distances in millimetres; doorType is single, double, sliding, or opening.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        wallId: z.string(),
        offsetMm: z.number(),
        widthMm: z.number().positive().optional().describe("Opening width in millimetres as a number."),
        heightMm: z.number().positive().optional(),
        swing: z.enum(["left", "right"]).optional(),
        doorType: z.enum(["single", "double", "sliding", "opening"]).optional().describe("Door category: single, double, sliding, or opening."),
        lintel: LintelSchema.optional().describe(LINTEL_HINT),
        name: z.string().optional(),
      }),
      example: {
        levelId: "lvl_ground",
        wallId: "gf_ext_s",
        offsetMm: 1200,
        widthMm: 910,
        doorType: "sliding",
        name: "New door",
      },
    },
    {
      type: "architecture.addWindow",
      summary: "Host a window on an existing wall. offsetMm is from wall point A along the centreline.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        wallId: z.string(),
        offsetMm: z.number(),
        widthMm: z.number().positive().optional(),
        heightMm: z.number().positive().optional(),
        sillHeightMm: z.number().nonnegative().optional(),
        lintel: LintelSchema.optional().describe(LINTEL_HINT),
        name: z.string().optional(),
      }),
      example: {
        levelId: "lvl_ground",
        wallId: "gf_ext_n",
        offsetMm: 2000,
        widthMm: 1200,
        name: "New window",
      },
    },
    {
      type: "architecture.addRoom",
      summary:
        "Add a named room with an explicit polygon (millimetres). Area is computed, never stored. Keep the polygon in sync with surrounding walls.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        polygon: z.array(Point).min(3),
        name: z.string(),
        roomType: z.enum(ROOM_TYPES).optional(),
        tags: z.array(z.string()).optional(),
      }),
      example: {
        levelId: "lvl_ground",
        name: "Bedroom 4",
        roomType: "bedroom",
        polygon: [
          { x: 12100, y: 200 },
          { x: 15600, y: 200 },
          { x: 15600, y: 4200 },
          { x: 12100, y: 4200 },
        ],
      },
    },
    {
      type: "architecture.addRoof",
      summary: "Add a roof on a level. A supplied outline keeps its shape and size and is centered over the exterior wall loop by default. Leave the outline out to use the wall loop itself, including a 450 mm eave overhang. Set fitToExteriorWalls to false only when the roof should stay at a separate location.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        polygon: z.array(Point).min(3).optional(),
        fitToExteriorWalls: z.boolean().optional(),
        pitchDeg: z.number().nonnegative().optional(),
        roofType: z.enum(["gable", "hip", "flat", "shed"]).optional(),
        name: z.string().optional(),
      }),
      example: {
        levelId: "lvl_level1",
        name: "Main roof",
        pitchDeg: 22.5,
        roofType: "hip",
      },
    },
  ];
}
