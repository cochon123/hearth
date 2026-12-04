/**
 * Numbers, measures, money, moments and counts, written by the language (docs/rebuild/step6-layouts.md, 2.3). The language gives the separators, the month names, the plural rules and the words around
 * a number; the house gives its units (metric or imperial) and its currency.
 *
 * `locale` overrides the language's own formats where a screen must keep another's for now (the chat's clock keeps the browser's until the studio switches formats per language).
 */
import formatsTable from "./compiled/en/formats";
import { domain, intlLocale, language } from "./runtime";
import type { DisplayUnits, Language, Measure, Money, When } from "./types";

export const formats = domain("formats", formatsTable);

export interface FormatOptions {
  lang?: Language;
  /** The `Intl` locale for numbers and dates; the language's when absent. */
  locale?: string;
}

const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.PluralRules>();

function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat | Intl.PluralRules>(kind: string, locale: string, options: object, make: () => T): T {
  const key = `${kind}|${locale}|${JSON.stringify(options)}`;
  let f = cache.get(key) as T | undefined;
  if (!f) {
    f = make();
    cache.set(key, f);
  }
  return f;
}

function localeOf(opts: FormatOptions = {}): string {
  return opts.locale ?? intlLocale(opts.lang ?? language());
}

export function numberFormat(opts: FormatOptions & { format?: Intl.NumberFormatOptions } = {}): Intl.NumberFormat {
  const locale = localeOf(opts);
  const format = opts.format ?? {};
  return cached("number", locale, format, () => new Intl.NumberFormat(locale, format));
}

export function dateFormat(opts: FormatOptions & { format?: Intl.DateTimeFormatOptions } = {}): Intl.DateTimeFormat {
  const locale = localeOf(opts);
  const format = opts.format ?? {};
  return cached("date", locale, format, () => new Intl.DateTimeFormat(locale, format));
}

/** A number in the language's format (`1,234.5`; `1 234,5` in French). */
export function formatNumber(n: number, opts: FormatOptions & { format?: Intl.NumberFormatOptions } = {}): string {
  return numberFormat(opts).format(n);
}

/** Which plural form a count takes in the language (`one`, `other`...): French says 0 and 1 in the singular, English only 1. */
export function pluralCategory(n: number, opts: FormatOptions = {}): Intl.LDMLPluralRule {
  const locale = localeOf(opts);
  return cached("plural", locale, {}, () => new Intl.PluralRules(locale)).select(n);
}

/** An amount in its currency, in the language's format: `$12,400` (`whole`), `$12,400.00`. */
export function formatMoney(money: Money, opts: FormatOptions & { whole?: boolean } = {}): string {
  return formatNumber(money.amount, { ...opts, format: { style: "currency", currency: money.currency, ...(opts.whole ? { maximumFractionDigits: 0 } : {}) } });
}

const MM_PER_M = 1000;
const MM2_PER_M2 = 1_000_000;
const MM_PER_INCH = 25.4;
const FT2_PER_M2 = 10.76391041671;
const FT3_PER_M3 = 35.3146667;
const FRACTIONS = ["", " 1/4", " 1/2", " 3/4"];
const SIZE_INCH_LIMIT = 36;
const MINUS = "−";

/** A number with `digits` decimals, rounded as `toFixed` rounds (the double's exact value: 1.005 is "1.00"), with the language's decimal separator and minus sign, and no grouping. */
function fixed(n: number, digits: number, opts: FormatOptions): string {
  const parts = numberFormat({ ...opts, format: { minimumFractionDigits: 1 } }).formatToParts(-1.5);
  const decimal = parts.find((p) => p.type === "decimal")?.value ?? ".";
  const minus = parts.find((p) => p.type === "minusSign")?.value ?? "-";
  return n.toFixed(digits).replace("-", minus).replace(".", decimal);
}

function feetAndInches(mm: number, opts: FormatOptions): string {
  const totalIn = mm / MM_PER_INCH;
  let feet = Math.floor(Math.abs(totalIn) / 12);
  let inches = Math.round(Math.abs(totalIn) - feet * 12);
  if (inches === 12) {
    feet += 1;
    inches = 0;
  }
  return formats.t("measure.feet-inches", { sign: mm < 0 ? MINUS : "", feet: String(feet), inches: String(inches) }, opts.lang);
}

export interface MeasureOptions extends FormatOptions {
  /** The house's units. */
  units?: DisplayUnits;
  /** Digits after the separator: 2 for a length, 1 for an area, 0 for a volume, unless given. */
  digits?: number;
}

/**
 * A measure in the house's units. Lengths (`mm`): `3.60 m`, or feet and inches (`11'-10"`). Areas (`mm2`, `m2`): `35.8 m²`, `385.9 ft²`. Volumes (`m3`): `12 m³`, `424 ft³`. Other units are a
 * number in the language's format.
 */
export function formatMeasure(m: Measure, opts: MeasureOptions = {}): string {
  const imperial = opts.units === "imperial";
  const lang = opts.lang;
  switch (m.unit) {
    case "mm":
      return imperial ? feetAndInches(m.value, opts) : formats.t("measure.metre", { value: fixed(m.value / MM_PER_M, opts.digits ?? 2, opts) }, lang);
    case "mm2":
    case "m2": {
      const m2 = m.unit === "mm2" ? m.value / MM2_PER_M2 : m.value;
      return imperial ? formats.t("measure.square-foot", { value: fixed(m2 * FT2_PER_M2, opts.digits ?? 1, opts) }, lang) : formats.t("measure.square-metre", { value: fixed(m2, opts.digits ?? 1, opts) }, lang);
    }
    case "m3":
      return imperial ? formats.t("measure.cubic-foot", { value: fixed(m.value * FT3_PER_M3, opts.digits ?? 0, opts) }, lang) : formats.t("measure.cubic-metre", { value: fixed(m.value, opts.digits ?? 0, opts) }, lang);
    default:
      return formatNumber(m.value, opts);
  }
}

/** A small size (a door width, a pipe bore) the way trades say it: `760 mm`; in imperial, whole and quarter inches below 3 ft (`30"`, `1 1/2"`), feet and inches above. */
export function formatSize(mm: number, opts: MeasureOptions = {}): string {
  if (opts.units !== "imperial") return formats.t("measure.millimetre", { value: fixed(Math.round(mm) || 0, 0, opts) }, opts.lang);
  const quarters = Math.round((Math.abs(mm) / MM_PER_INCH) * 4);
  if (quarters >= SIZE_INCH_LIMIT * 4) return feetAndInches(mm, opts);
  const whole = Math.floor(quarters / 4);
  const fraction = FRACTIONS[quarters % 4]!;
  return formats.t("measure.inches", { sign: mm < 0 && quarters > 0 ? MINUS : "", inches: whole === 0 && fraction ? fraction.trim() : `${whole}${fraction}` }, opts.lang);
}

const CLOCK: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
const DAY_MONTH: Intl.DateTimeFormatOptions = { month: "numeric", day: "numeric" };
const DAY_MONTH_YEAR: Intl.DateTimeFormatOptions = { month: "numeric", day: "numeric", year: "numeric" };
const DATE_TIME: Intl.DateTimeFormatOptions = { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" };

function at(when: When | number): Date | null {
  const ms = typeof when === "number" ? when : when.at;
  return Number.isFinite(ms) && ms > 0 ? new Date(ms) : null;
}

/** A moment relative to now: today `11:42 AM`; yesterday `yesterday at 11:42 AM`; this year `9/12 11:42 AM`; another year `9/12/2025 11:42 AM`. Empty for no moment. */
export function formatWhen(when: When | number, opts: FormatOptions & { now?: number } = {}): string {
  const date = at(when);
  const nowMs = opts.now ?? Date.now();
  if (!date || !Number.isFinite(nowMs)) return "";
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfDay) / 86_400_000);
  const time = dateFormat({ ...opts, format: CLOCK }).format(date);
  if (dayDiff <= 0) return time;
  if (dayDiff === 1) return formats.t("when.yesterday", { time }, opts.lang);
  const day = dateFormat({ ...opts, format: date.getFullYear() === now.getFullYear() ? DAY_MONTH : DAY_MONTH_YEAR }).format(date);
  return formats.t("when.earlier", { date: day, time }, opts.lang);
}

/** A moment in full, on hover: `2:46 PM, 16th September 2026`. The month is the language's word for it whatever `locale` says. */
export function formatWhenFull(when: When | number, opts: FormatOptions = {}): string {
  const date = at(when);
  if (!date) return "";
  const time = dateFormat({ ...opts, format: CLOCK }).format(date);
  const month = dateFormat({ lang: opts.lang, format: { month: "long" } }).format(date);
  return formats.t("when.full", { time, day: date.getDate(), month, year: String(date.getFullYear()) }, opts.lang);
}

/** A date and time in the language's short numeric format: `9/16/2026, 2:46:00 PM`. */
export function formatDateTime(when: When | number | Date, opts: FormatOptions = {}): string {
  const date = when instanceof Date ? when : at(when);
  return date ? dateFormat({ ...opts, format: DATE_TIME }).format(date) : "";
}
