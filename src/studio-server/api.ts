import { studioHostAllowed } from "@/ai/host-policy";
import { POST as attachments } from "./attachments";
import { POST as deliverables } from "./deliverables";
import { GET as localAgent } from "./local-agent";
import { POST as printPdf } from "./print-pdf";

type Handler = (request: Request) => Promise<Response>;

/** The studio's whole server side: every route, and the methods each answers. Nothing else under `/api/` exists. */
export const STUDIO_API: Readonly<Record<string, Readonly<Partial<Record<"GET" | "POST", Handler>>>>> = {
  "/api/attachments": { POST: attachments },
  "/api/deliverables": { POST: deliverables },
  "/api/print-pdf": { POST: printPdf },
  "/api/local-agent": { GET: localAgent },
};

/**
 * Answer a request for the studio's own API, or `undefined` when it is not one.
 *
 * Every route first passes the Host check. A hostile page can point its own name at this machine and then looks same-origin to the browser, so the name it used in `Host` is the only
 * thing that gives it away. The routes keep their own checks where they have them; this one covers the rest, and any route added later.
 */
export async function handleStudioApi(request: Request): Promise<Response | undefined> {
  const url = new URL(request.url);
  if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return undefined;
  if (!(await studioHostAllowed(request.headers.get("host") ?? url.host))) {
    return Response.json({ error: "Host is not allowed." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const route = STUDIO_API[url.pathname];
  if (!route) return Response.json({ error: "Not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  // What the route answers, as the browser asks for it: HEAD is a GET without the body, OPTIONS names the methods.
  const methods = [...Object.keys(route), ...(route.GET ? ["HEAD"] : []), "OPTIONS"].join(", ");
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { Allow: methods, "Cache-Control": "no-store" } });
  const head = request.method === "HEAD" && route.GET !== undefined;
  const handler = head ? route.GET : route[request.method as "GET" | "POST"];
  if (!handler) {
    return Response.json({ error: "Method not allowed." }, { status: 405, headers: { Allow: methods, "Cache-Control": "no-store" } });
  }
  const response = await handler(head ? new Request(request.url, { method: "GET", headers: request.headers }) : request);
  if (!head) return response;
  await response.body?.cancel().catch(() => undefined);
  return new Response(null, { status: response.status, headers: response.headers });
}
