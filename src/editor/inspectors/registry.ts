import type { HouseElement } from "@/core/model/elements";

/** The system whose inspector edits this element; the active one when it has none. */
export function owningSystemId(element: HouseElement | undefined, fallbackSystemId: string): string {
  return element?.systemId || fallbackSystemId;
}
