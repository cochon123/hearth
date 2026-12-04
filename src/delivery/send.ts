import type { HouseModel } from "@/core/model/types";
import type { SendPlatform, BimStats } from "@/core/bim/types";
import { requestDelivery, deliveryFilename } from "./client";

/** The service returns the finished interchange and summary, never its compiler. */
export async function remoteSendHouse(model: HouseModel, platform: SendPlatform) {
  const response = await requestDelivery({ kind: platform, model });
  const stats = JSON.parse(response.headers.get("x-hearth-bim-stats") ?? "null") as BimStats | null;
  const schema = response.headers.get("x-hearth-bim-schema");
  if (!stats || (schema !== "IFC4" && schema !== "IFC2X3")) throw new Error("Hearth could not prepare that building handoff.");
  return {
    platform, schema, stats, filename: deliveryFilename(response, "house.ifc"),
    mime: "application/x-step" as const, body: await response.text(),
  };
}
