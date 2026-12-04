import { POST as deliver } from "./deliverables";
import { DeliveryError, deliveryErrorResponse, readDeliveryBody } from "@/delivery/transport";

/** Compatibility for earlier browser sessions; generation still happens remotely. */
export async function POST(request: Request): Promise<Response> {
  try {
    const payload = JSON.parse(await readDeliveryBody(request)) as unknown;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new SyntaxError();
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    return deliver(new Request(request.url, {
      method: "POST", headers, body: JSON.stringify({ ...payload, kind: "print" }),
    }));
  } catch (error) {
    return deliveryErrorResponse(error instanceof SyntaxError ? new DeliveryError(400, "Hearth could not read that house.") : error);
  }
}
