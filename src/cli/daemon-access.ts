import crypto from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";

export const DAEMON_MAX_BODY_BYTES = 256 * 1024;

export type DaemonRoute = "health" | "status" | "agent" | "house" | "account" | "mcp" | "other";

interface DaemonGateOk {
  ok: true;
  origin?: string;
}

interface DaemonGateDeny {
  ok: false;
  status: number;
  error: string;
}

type DaemonGate = DaemonGateOk | DaemonGateDeny;

function normalizeOriginList(origins: readonly string[]): string[] {
  const out: string[] = [];
  for (const origin of origins) {
    const trimmed = origin.trim().replace(/\/+$/, "");
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

export function exactAllowedOrigin(
  origin: string | undefined,
  allowed: readonly string[],
): string | undefined {
  if (!origin) return undefined;
  const trimmed = origin.trim().replace(/\/+$/, "");
  return allowed.includes(trimmed) ? trimmed : undefined;
}

export function headerValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export function extractBearerToken(authorization: string | string[] | undefined): string | undefined {
  const raw = headerValue(authorization);
  if (!raw) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(raw.trim());
  return match?.[1];
}

function timingSafeEqualString(expected: string, actual: string | undefined): boolean {
  if (!actual) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  if (a.length !== b.length) {
    crypto.timingSafeEqual(a, a);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

/**
 * Loopback bind is not sufficient. Browser requests carry Origin and must match the
 * exact studio allowlist. Status, account, the houses and the agent socket always require
 * the session bearer token. MCP does not: what a design partner's program reaches the house tools with is
 * a grant for one conversation and turn (`tool-grants.ts`), checked by the route itself, and the daemon's own token opens nothing there. A rejected origin must not reach any side effect (CORS headers alone do not
 * stop the request).
 */
export function authorizeDaemonRequest(input: {
  origin: string | undefined;
  authorization: string | string[] | undefined;
  token: string;
  allowedOrigins: readonly string[];
  route: DaemonRoute;
}): DaemonGate {
  const allowed = normalizeOriginList(input.allowedOrigins);
  const origin = input.origin?.trim();
  const originAllowed = exactAllowedOrigin(origin, allowed);

  if (origin) {
    if (!originAllowed) {
      return { ok: false, status: 403, error: "Origin is not allowed." };
    }
  }

  // (`mcp` is not opened by the daemon's token: what a design partner reaches the house tools with is a grant for one conversation and turn, which the route itself checks)
  if (input.route === "status" || input.route === "agent" || input.route === "house" || input.route === "account") {
    const bearer = extractBearerToken(input.authorization);
    if (!timingSafeEqualString(input.token, bearer)) {
      return { ok: false, status: 401, error: "Missing or invalid daemon token." };
    }
  }

  return { ok: true, origin: originAllowed };
}

export function corsHeadersFor(origin: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, authorization",
    "Access-Control-Max-Age": "600",
    Vary: "Origin, Authorization",
  };
  if (origin) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

export function readContentLength(headers: IncomingHttpHeaders): number | undefined {
  const raw = headerValue(headers["content-length"]);
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}
