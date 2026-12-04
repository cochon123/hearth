import { formatMoney as formatAmount } from "@hearth/words";
import { addToGroup } from "@/systems/groups";
import type { QuantityLine } from "@/core/quantities";

/**
 * Fallback US-dollar unit costs for lines whose system did not price them
 * (older or third-party systems). Built-in systems always set `unitCostUsd`.
 */
const UNIT_COST_BY_KIND_UNIT: Record<string, number> = {
  "wall:m": 180,
  "door:ea": 650,
  "window:ea": 850,
  "room:m²": 95,
  "roof:m²": 180,
  "beam:m": 85,
  "post:ea": 120,
  "pipeRun:m": 28,
  "fixture:ea": 240,
  "outlet:ea": 45,
  "switch:ea": 38,
  "run:m": 22,
  "duct:m": 42,
};

const UNIT_COST_BY_UNIT: Record<string, number> = {
  m: 50,
  "m²": 80,
  ea: 100,
};

/**
 * Rough units of each currency per US dollar. The catalogue is priced in US
 * dollars; these turn it into a ballpark in the house's own money.
 */
export const USD_RATES: Record<string, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.78,
  CAD: 1.37,
  AUD: 1.52,
  NZD: 1.66,
  CHF: 0.88,
  DKK: 6.9,
  SEK: 10.5,
  NOK: 10.7,
  PLN: 3.95,
  MXN: 18.5,
  BRL: 5.4,
  ARS: 1000,
  CLP: 930,
  COP: 4000,
  JPY: 150,
  KRW: 1350,
  CNY: 7.2,
  INR: 84,
  SGD: 1.34,
  AED: 3.67,
  SAR: 3.75,
  ZAR: 18,
  NGN: 1500,
  KES: 130,
  EGP: 48,
  MAD: 9.9,
  XOF: 605,
  XAF: 605,
};

export const PRICED_CURRENCIES = Object.keys(USD_RATES);

/** A currency the build sheet can price in. Anything unknown stays in US dollars. */
function pricingCurrency(currency: string | undefined): string {
  const code = currency?.trim().toUpperCase();
  return code && code in USD_RATES ? code : "USD";
}

/** Lines whose quantity is already an amount of money (a system's own material estimate). */
function isMoneyLine(line: QuantityLine): boolean {
  return line.unit === "USD";
}

/** Takeoff lines already paid for elsewhere: listed, never totalled. */
function isReferenceLine(line: QuantityLine): boolean {
  return line.priced === false;
}

export function defaultUnitCost(line: QuantityLine): number {
  if (isReferenceLine(line)) return 0;
  if (isMoneyLine(line)) return 1;
  if (typeof line.unitCostUsd === "number" && Number.isFinite(line.unitCostUsd)) return line.unitCostUsd;
  const kindKey = `${line.kind}:${line.unit}`;
  if (kindKey in UNIT_COST_BY_KIND_UNIT) return UNIT_COST_BY_KIND_UNIT[kindKey]!;
  if (line.unit in UNIT_COST_BY_UNIT) return UNIT_COST_BY_UNIT[line.unit]!;
  return 75;
}

/** Unit cost in `currency`. Overrides are already in the house's money. */
export function unitCostFor(line: QuantityLine, overrides: Record<string, number>, currency = "USD"): number {
  if (isReferenceLine(line)) return 0;
  const over = overrides[line.id];
  if (typeof over === "number" && Number.isFinite(over)) return over;
  const rate = USD_RATES[pricingCurrency(currency)] ?? 1;
  return roundMoney(defaultUnitCost(line) * rate);
}

export interface PricedLine {
  line: QuantityLine;
  unitCost: number;
  total: number;
  overridden: boolean;
  /** Listed for the takeoff only; its cost sits in another line. */
  reference: boolean;
}

export interface SystemGroup {
  systemId: string;
  label: string;
  total: number;
  categories: CategoryGroup[];
}

interface CategoryGroup {
  kind: string;
  lines: PricedLine[];
  total: number;
}

export interface BuildSheetRollup {
  currency: string;
  priced: PricedLine[];
  systems: SystemGroup[];
  subtotal: number;
  contingencyPct: number;
  contingency: number;
  grandTotal: number;
}

export function priceBuildSheet(
  lines: readonly QuantityLine[],
  overrides: Record<string, number>,
  contingencyPct: number,
  options?: { labels?: Record<string, string>; systemOrder?: string[]; currency?: string },
): BuildSheetRollup {
  const currency = pricingCurrency(options?.currency);
  const priced: PricedLine[] = lines.map((line) => {
    const reference = isReferenceLine(line);
    const unitCost = unitCostFor(line, overrides, currency);
    return {
      line,
      unitCost,
      total: reference ? 0 : roundMoney(line.quantity * unitCost),
      overridden: !reference && typeof overrides[line.id] === "number",
      reference,
    };
  });

  const bySystem = new Map<string, PricedLine[]>();
  for (const p of priced) {
    addToGroup(bySystem, p.line.systemId, p);
  }

  const order = options?.systemOrder ?? [];
  const labels = options?.labels;
  const systems: SystemGroup[] = [...bySystem.entries()]
    .sort((a, b) => {
      const ia = order.indexOf(a[0]);
      const ib = order.indexOf(b[0]);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    })
    .map(([systemId, sysLines]) => {
      const catMap = new Map<string, PricedLine[]>();
      for (const p of sysLines) {
        addToGroup(catMap, p.line.kind, p);
      }
      const categories: CategoryGroup[] = [...catMap.entries()].map(([kind, catLines]) => ({
        kind,
        lines: catLines,
        total: roundMoney(catLines.reduce((s, l) => s + l.total, 0)),
      }));
      return {
        systemId,
        label: labels?.[systemId] ?? systemId,
        total: roundMoney(sysLines.reduce((s, l) => s + l.total, 0)),
        categories,
      };
    });

  const subtotal = roundMoney(priced.reduce((s, l) => s + l.total, 0));
  const pct = Number.isFinite(contingencyPct) ? contingencyPct : 0;
  const contingency = roundMoney(subtotal * (pct / 100));
  return {
    currency,
    priced,
    systems,
    subtotal,
    contingencyPct: pct,
    contingency,
    grandTotal: roundMoney(subtotal + contingency),
  };
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Whole amounts, e.g. "$12,400" or "€11,408", in the language's format. */
export function formatMoney(n: number, currency = "USD"): string {
  return formatAmount({ amount: n, currency: pricingCurrency(currency) }, { whole: true });
}

/** Line-item amounts with the currency's usual decimals. */
export function formatMoneyPrecise(n: number, currency = "USD"): string {
  return formatAmount({ amount: n, currency: pricingCurrency(currency) });
}
