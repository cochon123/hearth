import type { LucideIcon } from "lucide-react";
import {
  BedDouble,
  BookOpen,
  Lamp,
  Leaf,
  Refrigerator,
  Sofa,
  TreePine,
  Utensils,
} from "lucide-react";
import type { FurnishingCategory } from "@/systems/furnishings/catalog";

/** Presentation-only group icons. Keep these out of worker analysis imports. */
export const CATEGORY_ICONS: Record<FurnishingCategory, LucideIcon> = {
  living: Sofa,
  dining: Utensils,
  bedroom: BedDouble,
  work: BookOpen,
  kitchen: Refrigerator,
  lighting: Lamp,
  greenery: Leaf,
  outdoor: TreePine,
};
