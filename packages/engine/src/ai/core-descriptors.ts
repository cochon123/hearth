import { z } from "zod";
import { HouseSettingsSchema } from "@/core/model/schema";
import type { CommandDescriptor } from "@/systems/domain";

export const coreCommandDescriptors: CommandDescriptor[] = [
  {
    type: "house.setName",
    summary: "Rename the house document.",
    payloadSchema: z.object({ name: z.string().min(1) }),
    example: { name: "Willow Street house" },
  },
  {
    type: "house.setDescription",
    summary: "Set the house description.",
    payloadSchema: z.object({ description: z.string() }),
    example: { description: "A two-storey family house." },
  },
  {
    type: "house.updateSettings",
    summary: "Patch house settings (location, climate, display units, currency, building rules). Geometry stays millimetres.",
    // The engineer's check and the building approval are the person's to record, never the design partner's.
    payloadSchema: z.object({ settings: HouseSettingsSchema.omit({ engineering: true, approval: true }) }),
    example: { settings: { location: { country: "FR", region: "Lyon" }, climate: "mixed", units: "metric" } },
  },
  {
    type: "house.replace",
    summary: "Replace the entire house document. Prefer targeted commands.",
    payloadSchema: z.object({ model: z.unknown() }),
    example: { model: { schemaVersion: 1 } },
  },
  {
    type: "level.add",
    summary: "Add a storey. elevationMm is finished floor relative to ground.",
    payloadSchema: z.object({
      level: z.object({
        id: z.string(),
        name: z.string(),
        elevationMm: z.number(),
        heightMm: z.number().positive(),
        order: z.number(),
      }),
    }),
    example: {
      level: {
        id: "lvl_new",
        name: "Attic",
        elevationMm: 5400,
        heightMm: 2700,
        order: 2,
      },
    },
  },
  {
    type: "level.update",
    summary: "Patch a level by id.",
    payloadSchema: z.object({
      id: z.string(),
      patch: z.object({
        name: z.string().optional(),
        elevationMm: z.number().optional(),
        heightMm: z.number().positive().optional(),
        order: z.number().optional(),
      }),
    }),
    example: { id: "lvl_ground", patch: { name: "Ground floor" } },
  },
  {
    type: "level.remove",
    summary: "Remove a level and every element on it. The last remaining level cannot be removed.",
    payloadSchema: z.object({ id: z.string() }),
    example: { id: "lvl_level1" },
  },
  {
    type: "element.add",
    summary: "Add a fully-formed element. Prefer namespaced commands (architecture.addWall, …) when they exist.",
    payloadSchema: z.object({
      element: z.looseObject({
        id: z.string(),
        kind: z.string(),
        systemId: z.string(),
        levelId: z.string(),
        name: z.string().optional(),
        hostId: z.string().optional(),
        tags: z.array(z.string()).optional(),
      }),
    }),
    example: {
      element: {
        id: "room_new",
        kind: "room",
        systemId: "architecture",
        levelId: "lvl_ground",
        name: "Study",
        polygon: [
          { x: 0, y: 0 },
          { x: 3000, y: 0 },
          { x: 3000, y: 4000 },
          { x: 0, y: 4000 },
        ],
        roomType: "study",
      },
    },
  },
  {
    type: "element.update",
    summary: "Patch an existing element. id and kind cannot change.",
    payloadSchema: z.object({
      id: z.string(),
      patch: z.record(z.string(), z.unknown()),
    }),
    example: { id: "gf_room_living", patch: { name: "Living room" } },
  },
  {
    type: "element.remove",
    summary: "Delete an element. Hosted children (doors/windows on a wall) are removed with it.",
    payloadSchema: z.object({ id: z.string() }),
    example: { id: "gf_win_study" },
  },
  {
    type: "element.move",
    summary:
      "Translate an element by dx, dy millimetres. Any geometry field (position, points, a/b, polygon) moves. Wall-hosted elements stay hosted within 400 mm or detach. Circuits and zones are no-ops. Hosted openings travel with a moved wall. A moved wall keeps the design joined: walls meeting its ends stretch, walls teeing into it stay attached, and room edges on it follow. Pass detach: true to move the element alone.",
    payloadSchema: z.object({
      id: z.string(),
      dx: z.number(),
      dy: z.number(),
      detach: z.boolean().optional(),
    }),
    example: { id: "gf_ext_n", dx: 0, dy: -500 },
  },
  {
    type: "elements.move",
    summary:
      "Translate several elements together by dx, dy millimetres, as one step. Joined walls and room edges follow once (a shared corner is not moved twice), and openings on a moved wall are not moved again. Pass detach: true to move only the listed elements.",
    payloadSchema: z.object({
      ids: z.array(z.string()).min(1),
      dx: z.number(),
      dy: z.number(),
      detach: z.boolean().optional(),
    }),
    example: { ids: ["gf_ext_n", "gf_ext_e"], dx: 400, dy: -400 },
  },
  {
    type: "elements.batch",
    summary: "Add, update, and/or remove many elements in one command.",
    payloadSchema: z.object({
      add: z.array(z.unknown()).optional(),
      update: z
        .array(z.object({ id: z.string(), patch: z.record(z.string(), z.unknown()) }))
        .optional(),
      remove: z.array(z.string()).optional(),
    }),
    example: { remove: ["gf_win_study"] },
  },
];
