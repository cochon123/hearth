import { z } from "zod";
import type { BaseElement } from "@/core/model/elements";
import type { Point2 } from "@/core/geometry/points";
import { registerElementSchema, registerElementUpgrade } from "@/core/model/schema";
import { FURNISHING_TYPES, type FurnishingType } from "./catalog";

const Point2Schema = z.object({ x: z.number(), y: z.number() });

const BaseFields = {
  id: z.string().min(1),
  systemId: z.literal("furnishings"),
  levelId: z.string().min(1),
  name: z.string().optional(),
  hostId: z.string().optional(),
  tags: z.array(z.string()).optional(),
};

export interface FurnishingElement extends BaseElement {
  kind: "furnishings.object";
  systemId: "furnishings";
  objectType: FurnishingType;
  position: Point2;
  rotation: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  elevationMm: number;
  wallId?: string;
  offsetMm?: number;
}

declare module "@/core/model/elements" {
  interface ElementKindMap {
    "furnishings.object": FurnishingElement;
  }
}

const FurnishingSchema = z.object({
  ...BaseFields,
  kind: z.literal("furnishings.object"),
  objectType: z.enum(FURNISHING_TYPES),
  position: Point2Schema,
  rotation: z.number(),
  widthMm: z.number().positive(),
  depthMm: z.number().positive(),
  heightMm: z.number().positive(),
  elevationMm: z.number(),
  wallId: z.string().optional(),
  offsetMm: z.number().optional(),
});

registerElementSchema("furnishings.object", FurnishingSchema);

// Older houses hold made-up pieces ("custom"). Each keeps its own size, so it
// reads as a plain cabinet of that size rather than keeping the house closed.
registerElementUpgrade("furnishings.object", (el) => {
  if (typeof el.objectType === "string" && (FURNISHING_TYPES as readonly string[]).includes(el.objectType)) return el;
  const tall = typeof el.heightMm === "number" && el.heightMm >= 1200;
  return { ...el, objectType: tall ? "tall-cabinet" : "base-cabinet" };
});

export function isFurnishing(el: { kind: string }): el is FurnishingElement {
  return el.kind === "furnishings.object";
}
