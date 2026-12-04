import { documentOfShape } from "@/core/building-source";
import { deliveryEndpoint } from "./endpoint";
import { DEFAULT_DELIVERY_URL, type DeliveryRequest } from "./contracts";

/** What is sent: the request, and the document the shape was derived from, so that what the service builds is the building the studio shows. */
export function requestDeliveryBody(input: DeliveryRequest): string {
  const document = input.document ?? documentOfShape(input.model);
  return JSON.stringify(document === undefined ? input : { ...input, document });
}

/** Browsers use the local relay; installed helpers and the CLI use HTTPS directly. */
export async function requestDelivery(input: DeliveryRequest, signal?: AbortSignal): Promise<Response> {
  const browser = typeof window !== "undefined";
  const endpoint = browser ? "/api/deliverables" : process.env.HEARTH_DELIVERY_URL || DEFAULT_DELIVERY_URL;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (!browser && process.env.HEARTH_DELIVERY_ACCESS_TOKEN) {
    headers.Authorization = `Bearer ${process.env.HEARTH_DELIVERY_ACCESS_TOKEN}`;
  }
  const body = requestDeliveryBody(input);
  let response: Response;
  try {
    const timeout = AbortSignal.timeout(90_000);
    response = await fetch(browser ? endpoint : deliveryEndpoint(endpoint), {
      method: "POST", headers, body,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: "error", cache: "no-store",
    });
  } catch {
    throw new Error("Hearth could not reach the delivery service. Please check your connection and try again.");
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null) as { error?: unknown } | null;
    throw new Error(typeof data?.error === "string" ? data.error : "Hearth could not prepare that delivery. Please try again.");
  }
  return response;
}

export function deliveryFilename(response: Response, fallback: string): string {
  const name = /filename="([^"\r\n]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1];
  return name && /^[a-zA-Z0-9._-]+$/.test(name) ? name : fallback;
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadDelivery(input: DeliveryRequest): Promise<void> {
  const response = await requestDelivery(input);
  downloadBlob(deliveryFilename(response, `house.${input.kind === "print" ? "pdf" : input.kind}`), await response.blob());
}
