import { execFile } from "node:child_process";
import { normalizeHostName } from "./daemon";

/** Prints the JSON of `tailscale status --json --peers=false`, or throws. */
type StatusRunner = () => Promise<string>;

const TAILSCALE_COMMANDS = [
  "tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "C:\\Program Files\\Tailscale\\tailscale.exe",
];

function run(command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      ["status", "--json", "--peers=false"],
      { timeout: 3_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}

async function runTailscale(): Promise<string> {
  let last: unknown;
  for (const command of TAILSCALE_COMMANDS) {
    try {
      return await run(command);
    } catch (error) {
      last = error;
    }
  }
  throw last;
}

/**
 * This machine's own Tailscale addresses and name, normalised, from the output
 * of `tailscale status --json`. Only `Self` is read: never a peer, never a
 * pattern such as `*.ts.net` or `100.64.0.0/10`. Anything unexpected, or a
 * tailnet that is not running, gives an empty list.
 */
export function tailscaleSelfHosts(statusJson: string): string[] {
  let status: unknown;
  try {
    status = JSON.parse(statusJson);
  } catch {
    return [];
  }
  if (typeof status !== "object" || status === null) return [];
  const { Self: self, BackendState: state } = status as { Self?: unknown; BackendState?: unknown };
  if (state !== undefined && state !== "Running") return [];
  if (typeof self !== "object" || self === null) return [];
  const { TailscaleIPs: ips, DNSName: dnsName } = self as { TailscaleIPs?: unknown; DNSName?: unknown };
  const out = new Set<string>();
  for (const value of [...(Array.isArray(ips) ? ips : []), dnsName]) {
    if (typeof value !== "string") continue;
    const name = normalizeHostName(value);
    if (name) out.add(name);
  }
  return [...out];
}

/**
 * A cached view of this machine's Tailscale identities. The first request asks
 * `tailscale`; the answer (even "none") is kept for `ttlMs`, so a tailnet that
 * comes up later is noticed without a restart and a missing install costs one
 * failed lookup a minute. Failure is quiet by design.
 */
export function createTailscaleHostSource(
  runStatus: StatusRunner,
  options: { ttlMs?: number; now?: () => number } = {},
): () => Promise<string[]> {
  const ttlMs = options.ttlMs ?? 60_000;
  const now = options.now ?? Date.now;
  let cached: { at: number; hosts: string[] } | undefined;
  let inflight: Promise<string[]> | undefined;
  return () => {
    if (cached && now() - cached.at < ttlMs) return Promise.resolve(cached.hosts);
    inflight ??= runStatus()
      .then(tailscaleSelfHosts, () => [] as string[])
      .then((hosts) => {
        cached = { at: now(), hosts };
        return hosts;
      })
      .finally(() => {
        inflight = undefined;
      });
    return inflight;
  };
}

export const ownTailscaleHosts = createTailscaleHostSource(runTailscale);
