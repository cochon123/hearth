import { hostHeaderAllowed, studioHostOptions } from "./daemon";
import { ownTailscaleHosts } from "./tailscale-hosts";

/**
 * The port(s) the studio server really listens on, from what started it:
 * `PORT` (standalone server), `HEARTH_STUDIO_PORT` (dev script) and the ports of
 * the addresses in `HEARTH_STUDIO_ORIGIN`. Nothing in a request can add to this.
 */
export function studioListenPorts(env: Readonly<Record<string, string | undefined>> = process.env): number[] {
  const ports = new Set<number>();
  const add = (text: string | undefined) => {
    const port = Number(text);
    if (Number.isInteger(port) && port > 0 && port < 65536) ports.add(port);
  };
  add(env.PORT);
  add(env.HEARTH_STUDIO_PORT);
  for (const origin of (env.HEARTH_STUDIO_ORIGIN ?? "").split(",")) {
    try {
      add(new URL(origin.trim()).port);
    } catch {
      /* not a URL */
    }
  }
  return [...ports];
}

/**
 * The studio's Host rule: loopback, the owner's explicit lists
 * (`HEARTH_STUDIO_ORIGIN`, `HEARTH_ALLOWED_HOSTS`), and this machine's own
 * Tailscale addresses and name on the port the studio listens on. The local AI
 * server does not use the Tailscale part: it binds to loopback only, so a
 * tailnet name can never reach it.
 */
export async function studioHostAllowed(
  hostHeader: string | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<boolean> {
  const options = studioHostOptions(env);
  // Loopback and configured names need no lookup; only ask Tailscale when they do not match.
  if (hostHeaderAllowed(hostHeader, options)) return true;
  const machinePorts = studioListenPorts(env);
  if (!hostHeader || machinePorts.length === 0) return false;
  return hostHeaderAllowed(hostHeader, { machineHosts: await ownTailscaleHosts(), machinePorts });
}
