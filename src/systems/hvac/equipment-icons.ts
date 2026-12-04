import type { LucideIcon } from "lucide-react";
import { AirVent, CloudFog, Fan, Flame, RefreshCw, Square, Wind } from "lucide-react";
import type { HvacEquipmentType } from "@/systems/hvac/elements";

/** Presentation-only equipment icons. Keep these out of worker analysis imports. */
export const EQUIPMENT_ICONS: Record<HvacEquipmentType, LucideIcon> = {
  "air-handler": Fan,
  furnace: Flame,
  "heat-pump-outdoor": Wind,
  "mini-split-indoor": AirVent,
  "mini-split-outdoor": Square,
  erv: RefreshCw,
  "exhaust-fan": Fan,
  "range-hood": CloudFog,
};
