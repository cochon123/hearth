import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./deliverables";
import { POST as legacyPdf } from "./print-pdf";
import { deliveryEndpoint } from "@/delivery/endpoint";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
function request(input: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/deliverables", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(input),
  });
}

it("relays design inputs and caller credentials without adding a service secret", async () => {
  vi.stubEnv("HEARTH_DELIVERY_URL", "https://delivery.example/deliveries");
  vi.stubEnv("HEARTH_DELIVERY_ACCESS_TOKEN", "must-not-authorize-anonymous-web-visitors");
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("%PDF-finished", { headers: {
    "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="house.pdf"',
  } }));
  vi.stubGlobal("fetch", fetch);
  const response = await POST(request({ kind: "print", model: { id: "a" } }));
  expect(await response.text()).toBe("%PDF-finished");
  expect(response.headers.get("cache-control")).toBe("no-store");
  const options = fetch.mock.calls[0]![1] as RequestInit;
  expect(new Headers(options.headers).get("authorization")).toBeNull();
  expect(options.redirect).toBe("error");
  await POST(request({ kind: "svg" }, { Authorization: "Bearer personal-access" }));
  expect(new Headers((fetch.mock.calls[1]![1] as RequestInit).headers).get("authorization")).toBe("Bearer personal-access");
});

it("preserves upstream access denials and never falls back to a local generator", async () => {
  vi.stubGlobal("fetch", vi.fn<typeof globalThis.fetch>(async () => Response.json({ error: "Delivery access required." }, { status: 401 })));
  expect((await POST(request({ kind: "print" }))).status).toBe(401);
  vi.stubGlobal("fetch", vi.fn<typeof globalThis.fetch>(async () => { throw new Error("network unavailable"); }));
  expect((await POST(request({ kind: "print" }))).status).toBe(502);
});

it("accepts the browser host when Next uses a different internal hostname", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("finished"));
  vi.stubGlobal("fetch", fetch);
  const response = await POST(new Request("http://localhost:4711/api/deliverables", {
    method: "POST", body: "{}",
    headers: { Host: "127.0.0.1:4711", Origin: "http://127.0.0.1:4711" },
  }));
  expect(response.status).toBe(200);
  expect(fetch).toHaveBeenCalledOnce();
});

it("rejects cross-origin requests and insecure remote endpoints", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect((await POST(request({}, { Origin: "https://another.example" }))).status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
  for (const url of ["http://delivery.example/deliveries", "file:///etc/passwd", "https://user:password@delivery.example/deliveries"]) {
    expect(() => deliveryEndpoint(url)).toThrow();
  }
  expect(deliveryEndpoint("http://127.0.0.1:4713/deliveries").protocol).toBe("http:");
});

it("keeps the earlier PDF endpoint as a bounded relay and forces PDF format", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("%PDF-finished"));
  vi.stubGlobal("fetch", fetch);
  await legacyPdf(request({ model: { id: "a" }, kind: "revit" }));
  expect(JSON.parse((fetch.mock.calls[0]![1] as RequestInit).body as string).kind).toBe("print");
  expect((await legacyPdf(request(null))).status).toBe(400);
});
