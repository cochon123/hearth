import { capturePairingTokenFromUrl, loadDaemonToken, saveDaemonToken } from "@/editor/ai/daemon-token";
import { platform } from "@/platform";
import { DEFAULT_AGENT_WS_BASE } from "./constants";

export interface AgentEndpoint {
  url: string;
  token: string;
  hosted?: boolean;
}

let discovery: Promise<AgentEndpoint | undefined> | undefined;

export function buildAgentWsUrl(endpoint: AgentEndpoint): string {
  const url = new URL(endpoint.url, DEFAULT_AGENT_WS_BASE);
  if (!url.searchParams.has("token")) url.searchParams.set("token", endpoint.token);
  return url.toString();
}

export async function discoverLocalAgentEndpoint(): Promise<AgentEndpoint | undefined> {
  if (typeof window === "undefined") return undefined;
  // Startup probes share one bootstrap request, including its visitor cookie.
  if (discovery) return discovery;
  discovery = discoverEndpoint().finally(() => { discovery = undefined; });
  return discovery;
}

async function discoverEndpoint(): Promise<AgentEndpoint | undefined> {
  try {
    const response = await fetch("/api/local-agent", {
      cache: "no-store",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return undefined;
    const value = (await response.json()) as Partial<AgentEndpoint> & { available?: boolean };
    if (value.available !== true || typeof value.url !== "string" || typeof value.token !== "string") {
      return undefined;
    }
    const endpoint = { url: value.url, token: value.token, ...(value.hosted === true ? { hosted: true } : {}) };
    if (!endpoint.url.trim() || !endpoint.token.trim()) return undefined;
    saveDaemonToken(endpoint.token);
    return endpoint;
  } catch {
    return undefined;
  }
}

/** The local design service a browser studio is paired with (a paired token, or the one the studio's own server hands a page on its address); undefined where there is none. */
export async function resolveDaemonEndpoint(): Promise<AgentEndpoint | undefined> {
  const paired = capturePairingTokenFromUrl() || loadDaemonToken();
  const local = await discoverLocalAgentEndpoint();
  if (local) return local;
  return paired ? { url: DEFAULT_AGENT_WS_BASE, token: paired } : undefined;
}

/** The agent socket of this window: the app's own on the desktop; in a browser, the paired helper (`resolveDaemonEndpoint`). */
export function resolveAgentEndpoint(): Promise<AgentEndpoint | undefined> {
  return platform().ai.endpoint();
}
