export const HEARTH_DAEMON_PORT = 4712;
export const HEARTH_DAEMON_HOST = "127.0.0.1";
export const HEARTH_DAEMON_URL = `http://${HEARTH_DAEMON_HOST}:${HEARTH_DAEMON_PORT}`;

const HEARTH_STUDIO_ORIGINS = [
  "http://127.0.0.1:4711",
  "http://localhost:4711",
] as const;

const HEARTH_DAEMON_TOKEN_ENV = "HEARTH_DAEMON_TOKEN";
const HEARTH_STUDIO_ORIGIN_ENV = "HEARTH_STUDIO_ORIGIN";

export function studioOriginsFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): string[] {
  const origins: string[] = [...HEARTH_STUDIO_ORIGINS];
  const extra = env[HEARTH_STUDIO_ORIGIN_ENV]?.trim();
  if (!extra) return origins;
  for (const part of extra.split(",")) {
    const origin = part.trim().replace(/\/+$/, "");
    if (origin && !origins.includes(origin)) origins.push(origin);
  }
  return origins;
}

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/i;

const HOST_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST_NAME = new RegExp(`^${HOST_LABEL}(?:\\.${HOST_LABEL})*$`);

/**
 * One canonical form for a `Host` value, so equal addresses compare equal:
 * lower case, no final dot, IPv6 without brackets and in its shortest form.
 * Returns null for anything that is not a single plain host (lists, paths,
 * credentials, spaces, empty labels).
 */
export function parseHostHeader(raw: string): { name: string; port?: number } | null {
  const text = raw.trim().toLowerCase();
  const bracketed = /^\[([0-9a-f:.]+)\](?::(\d{1,5}))?$/.exec(text);
  let name: string;
  let portText: string | undefined;
  if (bracketed) {
    try {
      name = new URL(`http://[${bracketed[1]}]`).hostname.slice(1, -1);
    } catch {
      return null;
    }
    portText = bracketed[2];
  } else {
    const plain = /^([^:]+?)\.?(?::(\d{1,5}))?$/.exec(text);
    if (!plain || !HOST_NAME.test(plain[1])) return null;
    name = plain[1];
    portText = plain[2];
  }
  const port = portText === undefined ? undefined : Number(portText);
  if (port !== undefined && port > 65535) return null;
  return port === undefined ? { name } : { name, port };
}

/** Normalise an address or name as `tailscale status` prints it (no port). */
export function normalizeHostName(raw: string): string | null {
  const value = raw.trim();
  const parsed = parseHostHeader(value.includes(":") && !value.startsWith("[") ? `[${value}]` : value);
  return parsed && parsed.port === undefined ? parsed.name : null;
}

/**
 * DNS rebinding guard. A hostile page can make its own name resolve to this
 * machine; the browser then sends our requests with that name in `Host`.
 * Only loopback names are ours. When `port` is given, a port in `Host` must
 * match it (a missing port means 80). `extraOrigins` are studio addresses the
 * owner listed on purpose (e.g. `HEARTH_STUDIO_ORIGIN`); their host is allowed too.
 */
export function hostHeaderAllowed(
  hostHeader: string | undefined,
  opts: {
    port?: number;
    extraOrigins?: readonly string[];
    extraHosts?: readonly string[];
    /** This machine's own addresses and name (already normalised), allowed only on `machinePorts`. */
    machineHosts?: readonly string[];
    machinePorts?: readonly number[];
  } = {},
): boolean {
  const host = hostHeader?.trim();
  if (!host) return false;
  const match = LOOPBACK_HOST.exec(host);
  if (match) {
    if (opts.port === undefined) return true;
    return Number(match[2] ?? 80) === opts.port;
  }
  if (opts.machineHosts?.length && opts.machinePorts?.length) {
    const parsed = parseHostHeader(host);
    if (parsed && opts.machineHosts.includes(parsed.name) && opts.machinePorts.includes(parsed.port ?? 80)) {
      return true;
    }
  }
  if (opts.extraHosts?.some((allowed) => allowed.toLowerCase() === host.toLowerCase())) return true;
  for (const origin of opts.extraOrigins ?? []) {
    try {
      if (new URL(origin).host.toLowerCase() === host.toLowerCase()) return true;
    } catch {
      /* not a URL */
    }
  }
  return false;
}

/**
 * `hostHeaderAllowed` for a whole request, for the local AI server. Also
 * refuses what no browser sends and a proxy could use to disagree with us about
 * who is being asked: more than one `Host` header, and an absolute-form request
 * line (`GET http://name/...`) whose own authority is not ours either.
 * Forwarding headers (`X-Forwarded-Host`, `Forwarded`) are never read.
 */
export function requestHostAllowed(
  req: { headers: { host?: string | string[] }; rawHeaders?: readonly string[]; url?: string },
  opts: Parameters<typeof hostHeaderAllowed>[1] = {},
): boolean {
  const host = req.headers.host;
  if (typeof host !== "string") return false;
  const raw = req.rawHeaders ?? [];
  let hostCount = 0;
  for (let i = 0; i < raw.length; i += 2) if (raw[i].toLowerCase() === "host") hostCount += 1;
  if (hostCount > 1) return false;
  if (!hostHeaderAllowed(host, opts)) return false;
  if (req.url && /^[a-z][a-z0-9+.-]*:\/\//i.test(req.url)) {
    try {
      return hostHeaderAllowed(new URL(req.url).host, opts);
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * What the studio server accepts in `Host`, beyond loopback: the studio
 * addresses in `HEARTH_STUDIO_ORIGIN`, plus any names listed in
 * `HEARTH_ALLOWED_HOSTS` (comma-separated `name` or `name:port`) for a studio
 * served on a real domain or over a private network.
 */
export function studioHostOptions(env: Readonly<Record<string, string | undefined>> = process.env): {
  extraOrigins: string[];
  extraHosts: string[];
} {
  const extraHosts = (env.HEARTH_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return { extraOrigins: studioOriginsFromEnv(env), extraHosts };
}

export function daemonTokenFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const token = env[HEARTH_DAEMON_TOKEN_ENV]?.trim();
  return token || undefined;
}
