import type { HouseModel } from "@/core/model/types";
import type { PrintSheetEditor, PrintPdfResult } from "@/desktop/bridge";
import { platform } from "@/platform";

/** Save the branded sheet set: the app's own PDF at a place the person picks on the desktop, the delivery service's in a browser. */
export function deliverPrintSheet(
  model: HouseModel,
  editor: PrintSheetEditor,
): Promise<PrintPdfResult | null | undefined> {
  return platform().files.printPdf(model, editor);
}
