import type { HouseModel } from "@/core/model/types";
import type { PrintSheetEditor } from "@/desktop/bridge";

export const DELIVERY_KINDS = ["svg", "dxf", "csv", "print", "freecad", "revit"] as const;
export type DeliveryKind = typeof DELIVERY_KINDS[number];

/** Only design inputs cross the boundary; findings and quantities are checked remotely. */
export interface DeliveryRequest {
  kind: DeliveryKind;
  model: HouseModel;
  /**
   * The document the shape was derived from, where the studio has it (`documentOfShape`): the service reads the same building the studio shows, so the sheet, the print and the list agree to the cent. A
   * shape with no document is imported, as the studio does for an old house.
   */
  document?: unknown;
  activeLevelId?: string;
  editor?: PrintSheetEditor;
}

export const DEFAULT_DELIVERY_URL = "https://health.calgarypermit.ca/deliveries";
export const MAX_DELIVERY_BYTES = 10 * 1024 * 1024;
