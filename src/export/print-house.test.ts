import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import { PRINT_HOUSE_KEY, readPrintHouse, writePrintHouse } from "./print-house";

function memStore() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("print house handoff", () => {
  it("hands the live house to the sheet page", () => {
    const store = memStore();
    const model = createEmptyHouse();
    writePrintHouse(
      model,
      { priceOverrides: { line_1: 12 }, contingencyPct: 15 },
      [store],
    );
    const back = readPrintHouse([store]);
    expect(back?.model.id).toBe(model.id);
    expect(back?.editor).toEqual({ priceOverrides: { line_1: 12 }, contingencyPct: 15 });
  });

  it("ignores a stale handoff instead of printing yesterday's house", () => {
    const store = memStore();
    const model = createEmptyHouse();
    store.setItem(
      PRINT_HOUSE_KEY,
      JSON.stringify({ v: 1, printedAt: Date.now() - 60 * 60 * 1000, model, editor: {} }),
    );
    expect(readPrintHouse([store])).toBeNull();
  });

  it("ignores a corrupt handoff instead of printing garbage", () => {
    const store = memStore();
    store.setItem(PRINT_HOUSE_KEY, "not json{");
    expect(readPrintHouse([store])).toBeNull();
  });

  it("finds nothing when nothing was handed over", () => {
    expect(readPrintHouse([memStore()])).toBeNull();
  });
});
