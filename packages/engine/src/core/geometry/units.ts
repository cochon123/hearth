/** All geometry in the model is millimetres. Display helpers convert out. */

import { houseUnits, type DisplayUnits } from "../model/settings";
import type { HouseModel } from "../model/types";

const MM_PER_M = 1000;
export const MM2_PER_M2 = 1_000_000;
const MM_PER_INCH = 25.4;
export const MM_PER_FOOT = 304.8;
const FT2_PER_M2 = 10.76391041671;

export function mmToM(mm: number): number {
  return mm / MM_PER_M;
}

export function mToMm(m: number): number {
  return m * MM_PER_M;
}

export function mm2ToM2(mm2: number): number {
  return mm2 / MM2_PER_M2;
}

export function mmToFt(mm: number): number {
  return mm / MM_PER_FOOT;
}

export function ftToMm(ft: number): number {
  return ft * MM_PER_FOOT;
}

export function mm2ToFt2(mm2: number): number {
  return mm2ToM2(mm2) * FT2_PER_M2;
}

/** e.g. `11'-10"` */
export function formatLengthImperial(mm: number): string {
  const totalIn = mm / MM_PER_INCH;
  let feet = Math.floor(Math.abs(totalIn) / 12);
  let inches = Math.round(Math.abs(totalIn) - feet * 12);
  if (inches === 12) {
    feet += 1;
    inches = 0;
  }
  const sign = mm < 0 ? "−" : "";
  return `${sign}${feet}'-${inches}"`;
}

/**
 * Display a stored millimetre length. Storage is always mm; `units` is display only.
 * Metric: `3.60 m`. Imperial: `11'-10"`.
 */
export function formatLength(mm: number, units: DisplayUnits = "metric", digits = 2): string {
  if (units === "imperial") return formatLengthImperial(mm);
  return `${mmToM(mm).toFixed(digits)} m`;
}

/**
 * Display a stored mm² area. Metric: `35.8 m²`. Imperial: `385.9 ft²`.
 */
export function formatArea(mm2: number, units: DisplayUnits = "metric", digits = 1): string {
  if (units === "imperial") return `${mm2ToFt2(mm2).toFixed(digits)} ft²`;
  return `${mm2ToM2(mm2).toFixed(digits)} m²`;
}

export function formatMm(mm: number): string {
  return `${Math.round(mm)} mm`;
}

const SIZE_INCH_LIMIT = 36;
const FRACTIONS = ["", " 1/4", " 1/2", " 3/4"];

/**
 * Display a small stored size (a door width, a pipe bore, a member depth)
 * the way trades say it. Metric: `760 mm`. Imperial: whole and quarter
 * inches below 3 ft (`30"`, `1 1/2"`), feet and inches above (`6'-8"`).
 */
export function formatSize(mm: number, units: DisplayUnits = "metric"): string {
  if (units !== "imperial") return formatMm(mm);
  const quarters = Math.round(Math.abs(mm) / MM_PER_INCH * 4);
  if (quarters >= SIZE_INCH_LIMIT * 4) return formatLengthImperial(mm);
  const whole = Math.floor(quarters / 4);
  const fraction = FRACTIONS[quarters % 4]!;
  const sign = mm < 0 && quarters > 0 ? "−" : "";
  return `${sign}${whole === 0 && fraction ? fraction.trim() : `${whole}${fraction}`}"`;
}

export function formatQuantity(
  quantity: number,
  unit: string,
  units: DisplayUnits = "metric",
): { value: string; unit: string } {
  if (unit === "m") {
    return { value: formatLength(quantity * MM_PER_M, units), unit: "" };
  }
  if (unit === "m²" || unit === "m2") {
    return { value: formatArea(quantity * MM2_PER_M2, units), unit: "" };
  }
  const value = Number.isInteger(quantity) ? String(quantity) : quantity.toFixed(2);
  return { value, unit };
}

export function formatModelLength(model: HouseModel, mm: number, digits = 2): string {
  return formatLength(mm, houseUnits(model.settings), digits);
}

const FT3_PER_M3 = 35.3146667;

/** Display a volume given in m³. Metric: `12 m³`. Imperial: `424 ft³`. */
export function formatVolume(m3: number, units: DisplayUnits = "metric"): string {
  if (units === "imperial") return `${(m3 * FT3_PER_M3).toFixed(0)} ft³`;
  return `${m3.toFixed(0)} m³`;
}

export function formatModelVolume(model: HouseModel, m3: number): string {
  return formatVolume(m3, houseUnits(model.settings));
}

export function formatModelSize(model: HouseModel, mm: number): string {
  return formatSize(mm, houseUnits(model.settings));
}

export function formatModelArea(model: HouseModel, mm2: number, digits = 1): string {
  return formatArea(mm2, houseUnits(model.settings), digits);
}
