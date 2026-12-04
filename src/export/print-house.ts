import { safeParseHouseModel } from "@/core/model/schema";
import type { HouseModel } from "@/core/model/types";
import type { EditorPersist } from "@/editor/persistence";

export const PRINT_HOUSE_KEY = "hearth.print-house.v1";

/** A stashed sheet goes stale fast: it is one print-out, not a save. */
const PRINT_FRESH_MS = 15 * 60 * 1000;

type PrintEditor = Pick<EditorPersist, "priceOverrides" | "contingencyPct">;

interface PrintEnvelope {
  v: number;
  printedAt: number;
  model: unknown;
  editor: unknown;
}

type TextStore = Pick<Storage, "getItem" | "setItem">;

function liveStores(): TextStore[] {
  if (typeof window === "undefined") return [];
  const out: TextStore[] = [];
  try {
    out.push(window.sessionStorage);
  } catch {
    /* private mode */
  }
  try {
    out.push(window.localStorage);
  } catch {
    /* blocked storage */
  }
  return out;
}

function parseEditor(raw: unknown): PrintEditor {
  const fallback: PrintEditor = { priceOverrides: {}, contingencyPct: 10 };
  if (!raw || typeof raw !== "object") return fallback;
  const o = raw as Record<string, unknown>;
  const overrides =
    o.priceOverrides && typeof o.priceOverrides === "object" && !Array.isArray(o.priceOverrides)
      ? Object.fromEntries(
          Object.entries(o.priceOverrides as Record<string, unknown>).filter(
            (entry): entry is [string, number] =>
              typeof entry[1] === "number" && Number.isFinite(entry[1]),
          ),
        )
      : {};
  const pct =
    typeof o.contingencyPct === "number" && Number.isFinite(o.contingencyPct)
      ? Math.min(50, Math.max(0, o.contingencyPct))
      : 10;
  return { priceOverrides: overrides, contingencyPct: pct };
}

function parseEnvelope(raw: string | null): { model: HouseModel; editor: PrintEditor; printedAt: number } | null {
  if (!raw) return null;
  try {
    const envelope = JSON.parse(raw) as PrintEnvelope;
    if (!envelope || typeof envelope !== "object" || envelope.v !== 1) return null;
    const result = safeParseHouseModel(envelope.model);
    if (!result.success) return null;
    return {
      model: result.data,
      editor: parseEditor(envelope.editor),
      printedAt: typeof envelope.printedAt === "number" ? envelope.printedAt : 0,
    };
  } catch {
    return null;
  }
}

/**
 * Hand the live house to the sheet page. The sheet opens in a new tab with
 * no store of its own, so the model travels through storage. Written
 * synchronously right before opening, so the sheet can never show a stale
 * house — or the sample house — while work is open.
 */
export function writePrintHouse(
  model: HouseModel,
  editor: PrintEditor,
  stores: TextStore[] = liveStores(),
): void {
  if (stores.length === 0) return;
  const body = JSON.stringify({ v: 1, printedAt: Date.now(), model, editor });
  for (const store of stores) {
    try {
      store.setItem(PRINT_HOUSE_KEY, body);
    } catch {
      /* full or blocked: the next store still gets it */
    }
  }
}

function readStash(stores: TextStore[]): { model: HouseModel; editor: PrintEditor } | null {
  for (const store of stores) {
    let raw: string | null = null;
    try {
      raw = store.getItem(PRINT_HOUSE_KEY);
    } catch {
      continue;
    }
    const parsed = parseEnvelope(raw);
    if (!parsed) continue;
    if (Date.now() - parsed.printedAt > PRINT_FRESH_MS) continue;
    return { model: parsed.model, editor: parsed.editor };
  }
  return null;
}

/** The house the sheet page should draw, or null when nothing was handed over. */
export function readPrintHouse(stores: TextStore[] = liveStores()): {
  model: HouseModel;
  editor: PrintEditor;
} | null {
  const stashed = readStash(stores);
  if (stashed) return stashed;
  return null;
}
