import type { SendPlatform, BimStats, SendHouseResult } from "./types";
export type { SendPlatform } from "./types";

/** A house prepared for another building program, as the delivery service returns it. */
export type SendOutResult = Pick<SendHouseResult, "platform" | "filename" | "mime" | "body" | "stats">;

const SEND_OUT_DATA_KIND = "hearth.sendOut" as const;

interface SendOutPayload {
  kind: typeof SEND_OUT_DATA_KIND;
  platform: SendPlatform;
  filename: string;
  mime: "application/x-step";
  body: string;
  stats: BimStats;
}

export function isSendPlatform(value: unknown): value is SendPlatform {
  return value === "freecad" || value === "revit";
}

export function sendPlatformLabel(platform: SendPlatform): string {
  return platform === "freecad" ? "FreeCAD" : "Revit";
}

export function sendMenuLabel(platform: SendPlatform): string {
  return platform === "freecad" ? "Open in FreeCAD" : "Use in Revit";
}

export function sendReadyNotice(platform: SendPlatform): string {
  return platform === "freecad"
    ? "Ready for FreeCAD. Open the IFC from BIM — floors, walls, doors, and rooms stay a building."
    : "Ready for Revit. Open the IFC — levels, walls, doors, windows, and rooms stay a building.";
}

export function sendToolSummary(platform: SendPlatform): string {
  return platform === "freecad" ? "Prepared the house for FreeCAD" : "Prepared the house for Revit";
}

export function toSendOutPayload(result: SendOutResult): SendOutPayload {
  return {
    kind: SEND_OUT_DATA_KIND,
    platform: result.platform,
    filename: result.filename,
    mime: result.mime,
    body: result.body,
    stats: result.stats,
  };
}

export function isSendOutPayload(data: unknown): data is SendOutPayload {
  if (!data || typeof data !== "object") return false;
  const rec = data as { kind?: unknown; platform?: unknown; body?: unknown };
  return rec.kind === SEND_OUT_DATA_KIND && isSendPlatform(rec.platform) && typeof rec.body === "string";
}

export function describeSendStats(stats: BimStats): string {
  const parts = [
    stats.storeys === 1 ? "1 storey" : `${stats.storeys} storeys`,
    stats.walls === 1 ? "1 wall" : `${stats.walls} walls`,
    stats.spaces === 1 ? "1 room" : `${stats.spaces} rooms`,
  ];
  return parts.join(", ");
}
