import { z } from "zod";
import { Point2Schema } from "@/core/model/schema";
import type { CommandDescriptor } from "@/systems/domain";

const Point = Point2Schema;

export function describeStructureCommands(): CommandDescriptor[] {
  return [
    {
      type: "structure.addBeam",
      summary: "Add a structural beam segment. Coordinates in millimetres. Without a depth, the beam is made deep enough for its length.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        a: Point,
        b: Point,
        widthMm: z.number().positive().optional(),
        depthMm: z.number().positive().optional(),
        material: z.enum(["timber", "steel", "lvl"]).optional(),
        name: z.string().optional(),
      }),
      example: {
        levelId: "lvl_ground",
        a: { x: 400, y: 2700 },
        b: { x: 6800, y: 2700 },
        depthMm: 300,
        material: "lvl",
        name: "Binder",
      },
    },
    {
      type: "structure.addPost",
      summary: "Place a post (column) at a point. Without a height it stands the storey height; without a size it is wide enough for what it carries. A post on an upper floor needs support directly below it.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        position: Point,
        sizeMm: z.number().positive().optional(),
        heightMm: z.number().positive().optional(),
        material: z.enum(["timber", "steel"]).optional(),
        name: z.string().optional(),
      }),
      example: {
        levelId: "lvl_ground",
        position: { x: 3600, y: 2700 },
        sizeMm: 90,
        material: "timber",
        name: "New post",
      },
    },
    {
      type: "structure.setLoadBearing",
      summary: "Mark or unmark an architecture wall as load-bearing.",
      payloadSchema: z.object({
        wallId: z.string(),
        isLoadBearing: z.boolean(),
      }),
      example: { wallId: "gf_int_v7100", isLoadBearing: true },
    },
    {
      type: "structure.autoFrame",
      summary:
        "Frame the structure in one step: mark every wall that must carry the floor or roof above, size headers over wide openings, put a beam across any floor or roof that spans too far (with posts where the beam runs long), carry every post and bearing wall down to the ground, and resize undersized beams and posts. Leave levelId out to frame the whole house. Run it once the layout settles and again after anything that moves walls or opens rooms; running it twice changes nothing.",
      payloadSchema: z.object({
        levelId: z.string().optional(),
      }),
      example: { levelId: "lvl_ground" },
    },
  ];
}
