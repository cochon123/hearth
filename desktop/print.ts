/** The sheet set as a PDF, for the desktop app. The private delivery service draws the sheets; no drawing generator is distributed with the installed app. */
import type { HouseModel } from "../packages/engine/src/core/model/types";
import { requestDelivery } from "../src/delivery/client";

const PRINT_RENDER_TIMEOUT_MS = 90_000;

export function printEditor(raw: unknown): { priceOverrides: Record<string, number>; contingencyPct: number } {
  const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const candidate = value.priceOverrides;
  const priceOverrides =
    candidate && typeof candidate === "object" && !Array.isArray(candidate)
      ? Object.fromEntries(
          Object.entries(candidate as Record<string, unknown>).filter(
            (entry): entry is [string, number] =>
              typeof entry[1] === "number" && Number.isFinite(entry[1]),
          ),
        )
      : {};
  const rawPct = value.contingencyPct;
  const contingencyPct =
    typeof rawPct === "number" && Number.isFinite(rawPct)
      ? Math.min(50, Math.max(0, rawPct))
      : 10;
  return { priceOverrides, contingencyPct };
}

/**
 * The private delivery service draws the sheets for desktop and browser alike.
 * No drawing generator is distributed with the installed app.
 */
export async function renderPrintPdf(model: HouseModel, editor: unknown, document: unknown): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PRINT_RENDER_TIMEOUT_MS);
  try {
    const response = await requestDelivery({
      kind: "print", model, editor: printEditor(editor), document,
    }, controller.signal);
    return Buffer.from(await response.arrayBuffer());
  } catch (err) {
    if (controller.signal.aborted) throw new Error("The sheet set took too long to prepare.");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
