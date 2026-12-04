import { MAX_DELIVERY_BYTES } from "./contracts";

export class DeliveryError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Stop reading as soon as the limit is crossed, including chunked requests. */
export async function readDeliveryBody(request: Request): Promise<string> {
  if (Number(request.headers.get("content-length")) > MAX_DELIVERY_BYTES) {
    throw new DeliveryError(413, "That house is too large to deliver.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new DeliveryError(400, "Please choose a house to deliver.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_DELIVERY_BYTES) {
        await reader.cancel();
        throw new DeliveryError(413, "That house is too large to deliver.");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks).toString("utf8");
}

export function deliveryErrorResponse(error: unknown): Response {
  return Response.json({ error: error instanceof DeliveryError ? error.message : "Hearth could not prepare that delivery. Please try again." }, {
    status: error instanceof DeliveryError ? error.status : 502,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
