import { z } from "zod";
import { Point2Schema } from "@/core/model/schema";
import type { CommandDescriptor } from "@/systems/domain";
import { FURNISHING_TYPES } from "./catalog";

export function describeFurnishingsCommands(): CommandDescriptor[] {
  return [
    {
      type: "furnishings.addObject",
      summary:
        "Place a furnishing (sofa, bed, table, cabinet, plant, lamp, and the rest of the built-in collection). position is millimetres in level coordinates. rotation is degrees clockwise on the plan as drawn (+y points down the plan). A piece with a front (a seat, a bed, a desk, a cabinet, a television unit) has its back toward -y at rotation 0 and its front facing +y; 90 turns the front to -x, 180 to -y, 270 to +x. Tables and backless stools have no front. Turn each seat to face what it serves: around a table, a chair on the table's +y side takes 180, on its -y side 0, on its +x side 90, on its -x side 270; a desk chair stands on the desk's front side facing back toward it (a desk at 0 has its front at +y, so its chair takes 180); a sofa faces its television or the room. For a piece outside the collection (a piano, a pool table, a sauna bench), use the closest shape at its real widthMm, depthMm and heightMm and give it a clear name, then say it stands in for the real piece.",
      payloadSchema: z.object({
        id: z.string().optional(),
        levelId: z.string(),
        objectType: z.enum(FURNISHING_TYPES),
        position: Point2Schema,
        rotation: z.number().optional(),
        widthMm: z.number().positive().optional(),
        depthMm: z.number().positive().optional(),
        heightMm: z.number().positive().optional(),
        elevationMm: z.number().optional(),
        wallId: z.string().optional(),
        offsetMm: z.number().optional(),
        name: z.string().optional(),
      }),
      example: {
        levelId: "lvl_ground",
        objectType: "sofa-3",
        position: { x: 2800, y: 900 },
        rotation: 0,
        name: "Living sofa",
      },
    },
  ];
}
