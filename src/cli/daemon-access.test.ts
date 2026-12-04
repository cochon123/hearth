import { describe, expect, it } from "vitest";
import { authorizeDaemonRequest, extractBearerToken, exactAllowedOrigin } from "./daemon-access";

const origins = ["http://127.0.0.1:4711", "http://localhost:4711"];
const token = "test-token-value-0123456789abcdef";

describe("daemon access gate", () => {
  it("rejects a localhost origin that is not the studio port", () => {
    const gate = authorizeDaemonRequest({
      origin: "http://127.0.0.1:9999",
      authorization: `Bearer ${token}`,
      token,
      allowedOrigins: origins,
      route: "mcp",
    });
    expect(gate.ok).toBe(false);
    if (!gate.ok) expect(gate.status).toBe(403);
  });

  it("leaves the check of mcp's bearer to the route: it is a grant for one conversation and turn, not the daemon's token, so this gate does not take or refuse it", () => {
    for (const authorization of [undefined, "Bearer other", `Bearer ${token}`]) {
      const gate = authorizeDaemonRequest({ origin: "http://127.0.0.1:4711", authorization, token, allowedOrigins: origins, route: "mcp" });
      expect(gate.ok).toBe(true);
    }
  });

  it("allows mcp from the exact origin", () => {
    const gate = authorizeDaemonRequest({
      origin: "http://127.0.0.1:4711",
      authorization: `Bearer ${token}`,
      token,
      allowedOrigins: origins,
      route: "mcp",
    });
    expect(gate).toEqual({ ok: true, origin: "http://127.0.0.1:4711" });
  });

  it("allows mcp with no Origin (non-browser)", () => {
    const gate = authorizeDaemonRequest({
      origin: undefined,
      authorization: `Bearer ${token}`,
      token,
      allowedOrigins: origins,
      route: "mcp",
    });
    expect(gate.ok).toBe(true);
  });

  it("allows health from the studio origin without a token", () => {
    const gate = authorizeDaemonRequest({
      origin: "http://localhost:4711",
      authorization: undefined,
      token,
      allowedOrigins: origins,
      route: "health",
    });
    expect(gate.ok).toBe(true);
  });

  it("does not treat CORS allow-all localhost as sufficient", () => {
    expect(exactAllowedOrigin("http://127.0.0.1:3000", origins)).toBeUndefined();
    expect(exactAllowedOrigin("http://localhost:4711", origins)).toBe("http://localhost:4711");
  });

  it("requires a bearer for /codex/status", () => {
    const gate = authorizeDaemonRequest({
      origin: "http://127.0.0.1:4711",
      authorization: undefined,
      token,
      allowedOrigins: origins,
      route: "status",
    });
    expect(gate.ok).toBe(false);
    if (!gate.ok) expect(gate.status).toBe(401);
  });

  it("allows /codex/status with exact origin and matching bearer", () => {
    const gate = authorizeDaemonRequest({
      origin: "http://127.0.0.1:4711",
      authorization: `Bearer ${token}`,
      token,
      allowedOrigins: origins,
      route: "status",
    });
    expect(gate).toEqual({ ok: true, origin: "http://127.0.0.1:4711" });
  });

  it("requires a bearer for /codex/account", () => {
    const gate = authorizeDaemonRequest({
      origin: "http://127.0.0.1:4711",
      authorization: undefined,
      token,
      allowedOrigins: origins,
      route: "account",
    });
    expect(gate.ok).toBe(false);
    if (!gate.ok) expect(gate.status).toBe(401);
  });

  it("rejects /codex/account for a disallowed origin even with a token", () => {
    const gate = authorizeDaemonRequest({
      origin: "http://127.0.0.1:9999",
      authorization: `Bearer ${token}`,
      token,
      allowedOrigins: origins,
      route: "account",
    });
    expect(gate.ok).toBe(false);
    if (!gate.ok) expect(gate.status).toBe(403);
  });

  it("allows /codex/account and /mcp with exact origin and matching bearer", () => {
    expect(
      authorizeDaemonRequest({
        origin: "http://127.0.0.1:4711",
        authorization: `Bearer ${token}`,
        token,
        allowedOrigins: origins,
        route: "account",
      }),
    ).toEqual({ ok: true, origin: "http://127.0.0.1:4711" });
    expect(
      authorizeDaemonRequest({
        origin: undefined,
        authorization: `Bearer ${token}`,
        token,
        allowedOrigins: origins,
        route: "mcp",
      }).ok,
    ).toBe(true);
  });

  it("parses bearer tokens", () => {
    expect(extractBearerToken("Bearer abc")).toBe("abc");
    expect(extractBearerToken("basic abc")).toBeUndefined();
  });
});
