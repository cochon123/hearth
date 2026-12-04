import type { LucideIcon } from "lucide-react";
import {
  ArrowDownToLine,
  Bath,
  CircleDot,
  Gauge,
  Droplets,
  Flame,
  ShowerHead,
  SquareStack,
  Toilet,
  UtensilsCrossed,
  WashingMachine,
  Waves,
} from "lucide-react";
import type { FixtureType } from "@/systems/plumbing/types";

/** Presentation-only fixture icons. Keep these out of worker analysis imports. */
export const FIXTURE_ICONS: Record<FixtureType, LucideIcon> = {
  toilet: Toilet,
  lavatory: Droplets,
  "kitchen-sink": UtensilsCrossed,
  shower: ShowerHead,
  bathtub: Bath,
  dishwasher: SquareStack,
  "washing-machine": WashingMachine,
  "water-heater": Flame,
  "hose-bib": Droplets,
  "utility-sink": Waves,
  "floor-drain": CircleDot,
  "water-service": Gauge,
  "sewer-connection": ArrowDownToLine,
};
