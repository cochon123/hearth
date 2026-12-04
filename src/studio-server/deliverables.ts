import { deliveryEndpoint } from "@/delivery/endpoint";
import { DEFAULT_DELIVERY_URL } from "@/delivery/contracts";
import { DeliveryError, deliveryErrorResponse, readDeliveryBody } from "@/delivery/transport";

/** Relay only. The standalone app must never contain a deliverable generator. */
export async function POST(request: Request): Promise<Response> {
  try {
    const origin = request.headers.get("origin");
    if (origin) {
      let incoming: URL;
      try { incoming = new URL(origin); }
      catch { throw new DeliveryError(403, "Open the delivery from your Hearth studio."); }
      // Next's internal request URL can use localhost even when the studio is
      // served as 127.0.0.1 or through TLS. The browser's Host is the authority.
      const host = request.headers.get("host") ?? new URL(request.url).host;
      if (!["http:", "https:"].includes(incoming.protocol) || incoming.host !== host) {
        throw new DeliveryError(403, "Open the delivery from your Hearth studio.");
      }
    }
    const endpoint = deliveryEndpoint(process.env.HEARTH_DELIVERY_URL || DEFAULT_DELIVERY_URL);
    const headers = new Headers({ "Content-Type": "application/json" });
    // Forward the caller's credential; never promote anonymous requests using a service secret.
    const authorization = request.headers.get("authorization");
    if (authorization) headers.set("Authorization", authorization);
    const response = await fetch(endpoint, {
      method: "POST", headers, body: await readDeliveryBody(request),
      signal: AbortSignal.timeout(90_000), redirect: "error", cache: "no-store",
    });
    const outgoing = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    for (const name of ["content-type", "content-disposition", "retry-after", "x-hearth-bim-stats", "x-hearth-bim-schema"]) {
      const value = response.headers.get(name);
      if (value) outgoing.set(name, value);
    }
    return new Response(response.body, { status: response.status, headers: outgoing });
  } catch (error) { return deliveryErrorResponse(error); }
}
