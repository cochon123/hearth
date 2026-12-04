import { formatModelArea, formatModelLength, MM2_PER_M2 } from "@/core/geometry/units";
import type { HouseModel } from "@/core/model/types";
import type { PanelControl } from "../contracts";

type SliderControl = Extract<PanelControl, { type: "slider" }>;

/** Hours (0–24) as a clock time: 15.5 → "3:30 pm". */
export function formatClock(hours: number): string {
  const total = Math.round(((hours % 24) + 24) % 24 * 60);
  const h24 = Math.floor(total / 60) % 24;
  const minutes = total % 60;
  const suffix = h24 >= 12 ? "pm" : "am";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

/** Hours (0–24) as a part of the day, for a quiet caption: 17.5 → "Late afternoon". */
export function describeDaylight(hours: number): string {
  const h = ((hours % 24) + 24) % 24;
  if (h < 5 || h >= 21) return "Night";
  if (h < 8) return "Early morning";
  if (h < 11.5) return "Morning";
  if (h < 14) return "Midday";
  if (h < 17) return "Afternoon";
  if (h < 19) return "Late afternoon";
  return "Evening";
}

/** A slider's value in the house's own units. Lengths and areas follow the house's metric or imperial setting. */
export function formatSliderValue(model: HouseModel, unit: SliderControl["unit"], value: number): string {
  switch (unit) {
    case "mm":
      return formatModelLength(model, value);
    case "m2":
      return formatModelArea(model, value * MM2_PER_M2);
    case "deg":
      return `${Math.round(value)}°`;
    case "%":
      return `${Math.round(value)}%`;
    case "h":
      return formatClock(value);
    default:
      return String(Math.round(value * 100) / 100);
  }
}

/** Exposure in stops, signed: "+0.5", "0", "−1". */
export function formatExposure(stops: number): string {
  const rounded = Math.round(stops * 10) / 10;
  if (rounded === 0) return "0";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)}`;
}
