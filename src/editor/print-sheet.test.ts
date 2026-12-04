import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberShapeDocument } from "@/core/building-source";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HearthDesktopBridge } from "@/desktop/bridge";
import { setPlatformForTest } from "@/platform";
import { createDesktopPlatform } from "@/platform/desktop";
import { deliverPrintSheet } from "./print-sheet";

const exportPrintPdf = vi.fn(async () => ({ fileName: "house.pdf" }));
afterEach(() => setPlatformForTest(null));

describe("desktop print", () => {
  it("sends the source of the house shown in the studio to the native picker", async () => {
    const house = createEmptyHouse();
    const document = { spaces: { courtyard: { intent: "open-to-sky" } } };
    rememberShapeDocument(house, document);
    const editor = { priceOverrides: {}, contingencyPct: 10 };
    setPlatformForTest(createDesktopPlatform({ exportPrintPdf } as unknown as HearthDesktopBridge));

    await expect(deliverPrintSheet(house, editor)).resolves.toEqual({ fileName: "house.pdf" });
    expect(exportPrintPdf).toHaveBeenCalledWith(house, editor, document);
  });
});
