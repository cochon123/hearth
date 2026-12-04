import { z } from "zod";
import { registerElementSchema } from "@/core/model/schema";
import { FINISH_MATERIAL_IDS, type FinishMaterialId } from "./catalog";
import { FINISH_SURFACES, type FinishElement } from "./types";

const BaseFields = {
  id: z.string().min(1),
  systemId: z.literal("finishes"),
  levelId: z.string().min(1),
  name: z.string().optional(),
  tags: z.array(z.string()).optional(),
};

const FinishSchema = z.object({
  ...BaseFields,
  kind: z.literal("finishes.finish"),
  hostId: z.string().min(1),
  surface: z.enum(FINISH_SURFACES),
  materialId: z.enum(FINISH_MATERIAL_IDS as [FinishMaterialId, ...FinishMaterialId[]]),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .transform((value) => value.toLowerCase())
    .optional(),
  upToMm: z.number().positive().optional(),
  rotationDeg: z.number().optional(),
});

registerElementSchema("finishes.finish", FinishSchema);

export function isFinish(el: { kind: string }): el is FinishElement {
  return el.kind === "finishes.finish";
}
