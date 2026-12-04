import type { HearthAccountSettings } from "@/desktop/bridge";
import type { HearthProviderInfo } from "@/agent/providers";
import { HEARTH_DAEMON_URL } from "@/ai/daemon";
import { daemonAuthHeaders, loadDaemonToken } from "@/editor/ai/daemon-token";
import { fetchAgentProviders } from "./codex";
import { platform } from "@/platform";
import { notifyDesignProviderPreferenceChanged } from "./provider-preference-events";
import { discoverLocalAgentEndpoint } from "@/agent/client/endpoint";

export async function fetchAccountSettings(): Promise<HearthAccountSettings> {
  // Both look for partners on this computer; run them side by side.
  const [settings, providers] = await Promise.all([platform().ai.account(), fetchAgentProviders()]);
  return providers?.length ? mergeAgentProviders(settings, providers) : settings;
}

export function mergeAgentProviders(
  settings: HearthAccountSettings,
  providers: readonly HearthProviderInfo[],
): HearthAccountSettings {
  const current = new Map(settings.partners.map((partner) => [partner.id, partner]));
  // A partner found or signed in by either check counts: the host may have
  // looked before ChatGPT finished installing, or before a slow sign-in answered.
  const partners = providers.map((provider) => ({
    id: provider.id,
    label: current.get(provider.id)?.label ?? provider.label,
    installed: provider.installed || current.get(provider.id)?.installed === true,
    authenticated: provider.authenticated || current.get(provider.id)?.authenticated === true,
    canDesign: current.get(provider.id)?.canDesign ?? true,
  }));
  const selected = settings.provider !== "auto"
    ? partners.find((partner) => partner.id === settings.provider)?.id ?? settings.selected
    : partners.find((partner) => partner.authenticated)?.id
      ?? partners.find((partner) => partner.installed)?.id
      ?? null;
  return { ...settings, selected, partners };
}

export async function saveAccountSettings(next: {
  mode?: "machine" | "hearth";
  provider?: string;
}): Promise<HearthAccountSettings> {
  const saved = await platform().ai.setAccount(next);
  if (next.provider !== undefined) notifyDesignProviderPreferenceChanged(saved.provider);
  return saved;
}

/** The account settings of the helper a browser is paired with. */
export async function fetchDaemonAccount(): Promise<HearthAccountSettings> {
  const endpoint = await discoverLocalAgentEndpoint();
  const token = endpoint?.token || loadDaemonToken();
  if (!token) {
    return { mode: "machine", provider: "auto", selected: null, partners: [] };
  }
  const base = endpoint ? endpointHttpBase(endpoint.url) : HEARTH_DAEMON_URL;
  const res = await fetch(`${base}/codex/account`, {
    headers: daemonAuthHeaders(token),
  });
  if (!res.ok) {
    throw new Error("Could not read design partner settings.");
  }
  return (await res.json()) as HearthAccountSettings;
}

export async function postDaemonAccount(next: {
  mode?: "machine" | "hearth";
  provider?: string;
}): Promise<HearthAccountSettings> {
  const endpoint = await discoverLocalAgentEndpoint();
  if (endpoint?.hosted) throw new Error("The design partner is included with this demo.");
  const token = endpoint?.token || loadDaemonToken();
  if (!token) throw new Error("Pair this browser with the local Hearth helper first.");
  const base = endpoint ? endpointHttpBase(endpoint.url) : HEARTH_DAEMON_URL;
  const res = await fetch(`${base}/codex/account`, {
    method: "POST",
    headers: { "content-type": "application/json", ...daemonAuthHeaders(token) },
    body: JSON.stringify(next),
  });
  if (!res.ok) {
    throw new Error("Could not save design partner settings.");
  }
  return (await res.json()) as HearthAccountSettings;
}

function endpointHttpBase(socketUrl: string): string {
  const url = new URL(socketUrl);
  return `${url.protocol === "wss:" ? "https:" : "http:"}//${url.host}`;
}
