/**
 * How the painters write a measure: the house's own setting, `metric` or `imperial`. The building is millimetres (tenths of a millimetre in the drawing) whatever the setting; only the
 * writing changes: the dimension strings, the heights, the levels, the areas, a stair's riser and going, the scale and its bar. Pure text, so the figures a reader asks the painter for and
 * the ones the printed set writes beside it (`src/export/drawings/dims.ts`) are the same text.
 */
export type Units = "metric" | "imperial";

const MM_PER_INCH = 25.4;
export const MM_PER_FOOT = 304.8;
const FT2_PER_M2 = 10.76391041671;

/** Feet and whole inches: `11'-10"`. The minus sign is the true one, as the printed set writes it. */
export function feetInches(mm: number): string {
  const totalIn = Math.abs(mm) / MM_PER_INCH;
  let feet = Math.floor(totalIn / 12);
  let inches = Math.round(totalIn - feet * 12);
  if (inches === 12) {
    feet += 1;
    inches = 0;
  }
  return `${mm < 0 ? "−" : ""}${feet}'-${inches}"`;
}

/** A length of the drawing (tenths of a millimetre) as a dimension string: whole millimetres, or feet and inches. */
export function lengthText(tenths: number, units: Units = "metric"): string {
  return units === "imperial" ? feetInches(tenths / 10) : String(Math.round(tenths / 10));
}

/** The area of a room as the plan names it: `35.8 m²` to a tenth, or whole square feet. `area` is in square metres. */
export function areaText(m2: number, units: Units = "metric"): string {
  return units === "imperial" ? `${Math.round(m2 * FT2_PER_M2)} sq ft` : `${(Math.round(m2 * 10) / 10).toFixed(1)} m²`;
}

/** A rectangle's size under a room's name: `5.85 x 6.80 m`, or `19'-2" x 22'-4"`. The sides are in tenths of a millimetre. */
export function rectangleSizeText(w: number, h: number, units: Units = "metric"): string {
  return units === "imperial" ? `${feetInches(w / 10)} x ${feetInches(h / 10)}` : `${(w / 10000).toFixed(2)} x ${(h / 10000).toFixed(2)} m`;
}

/** A level on an elevation or a section: `+2.700` (metres from the datum, always signed), or feet and inches. */
export function levelText(z: number, units: Units = "metric"): string {
  if (units === "imperial") return feetInches(z / 10);
  return `${z >= 0 ? "+" : "-"}${(Math.abs(z) / 10000).toFixed(3)}`;
}

/** The scales a drawing is made at, as the printed set says them (model millimetres per paper millimetre to the words on the sheet). */
const IMPERIAL_SCALES: Record<number, string> = {
  24: '1/2" = 1\'-0"',
  32: '3/8" = 1\'-0"',
  48: '1/4" = 1\'-0"',
  64: '3/16" = 1\'-0"',
  96: '1/8" = 1\'-0"',
  128: '3/32" = 1\'-0"',
  192: '1/16" = 1\'-0"',
  384: '1/32" = 1\'-0"',
  768: '1/64" = 1\'-0"',
};

/** `1:50`; in feet and inches the architect's scale at that ratio (`1/4" = 1'-0"` at 48), and `1:ratio` for a ratio no architect's scale has. */
export function scaleText(ratio: number, units: Units = "metric"): string {
  return (units === "imperial" ? IMPERIAL_SCALES[ratio] : undefined) ?? `1:${ratio}`;
}

/** A pipe's size as a plan writes it: `Ø50` (millimetres), or the nominal inch size nearest it. */
export function pipeSizeText(mm: number, units: Units = "metric"): string {
  if (units === "imperial") {
    const table: [number, string][] = [[9.5, '3/8"'], [12.7, '1/2"'], [19, '3/4"'], [25.4, '1"'], [32, '1-1/4"'], [38, '1-1/2"'], [50, '2"'], [63, '2-1/2"'], [75, '3"'], [100, '4"'], [150, '6"']];
    let best = table[0]!;
    for (const row of table) if (Math.abs(row[0] - mm) < Math.abs(best[0] - mm)) best = row;
    return best[1];
  }
  return `Ø${Number.isInteger(mm) ? mm : mm.toFixed(1)}`;
}

/** A design airflow: cubic feet a minute, or litres a second. `cfm` is the document's number. */
export function airflowText(cfm: number, units: Units = "metric"): string {
  return units === "imperial" ? `${Math.round(cfm)} cfm` : `${Math.round(cfm * 0.4719)} L/s`;
}

/** A duct's size as a plan writes it: `Ø150` or `300x200` (millimetres), or `6" Ø` and `12"x8"`. Sizes in millimetres; `height` 0 is round. */
export function ductSizeText(widthMm: number, heightMm: number, units: Units = "metric"): string {
  if (heightMm > 0) return units === "imperial" ? `${Math.round(widthMm / 25.4)}"x${Math.round(heightMm / 25.4)}"` : `${widthMm}x${heightMm}`;
  return units === "imperial" ? `${Math.round(widthMm / 25.4)}" Ø` : `Ø${widthMm}`;
}
