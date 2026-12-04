import type { CodexStatus } from "@/desktop/bridge";
import { HEARTH_DAEMON_URL } from "@/ai/daemon";
import { getSharedAgentClient } from "@/agent/client/agent-client";
import { discoverLocalAgentEndpoint, resolveAgentEndpoint } from "@/agent/client/endpoint";
import type { AgentCommand, AgentEvent } from "@/agent/contracts";
import { PROVIDER_LABELS, type HearthProviderInfo, type StudioProviderId } from "@/agent/providers";
import { daemonAuthHeaders, loadDaemonToken } from "@/editor/ai/daemon-token";
import { platform } from "@/platform";
import type { CodexProbe } from "./types";

export const UNAVAILABLE: CodexProbe = {
  installed: false,
  authenticated: false,
  source: "none",
  message: "Connect an AI on this computer. This screen will not pretend a sign-in finished.",
};

export function fromStatus(status: CodexStatus, source: CodexProbe["source"]): CodexProbe {
  return {
    installed: status.installed,
    authenticated: status.authenticated,
    message: status.message,
    authMethod: status.authMethod,
    plan: status.plan,
    partner: status.partner,
    partnerLabel: status.partnerLabel,
    source,
  };
}

export async function fetchDaemonCodexStatus(token = ""): Promise<CodexProbe> {
  let daemonUrl = HEARTH_DAEMON_URL;
  if (!token) {
    const endpoint = await discoverLocalAgentEndpoint();
    if (endpoint) {
      token = endpoint.token;
      const socketUrl = new URL(endpoint.url);
      daemonUrl = `${socketUrl.protocol === "wss:" ? "https:" : "http:"}//${socketUrl.host}`;
    } else if (loadDaemonToken()) {
      token = loadDaemonToken();
    } else {
      return {
        installed: false,
        authenticated: false,
        source: "none",
        message: "Open the local Hearth service on this computer, then check again.",
      };
    }
  }
  try {
    const res = await fetch(`${daemonUrl}/codex/status`, {
      headers: daemonAuthHeaders(token),
    });
    if (res.status === 401 || res.status === 403) {
      return {
        installed: false,
        authenticated: false,
        source: "daemon",
        message: "That session code was not accepted. Copy it again from the helper window.",
      };
    }
    if (res.status === 404) {
      return {
        installed: false,
        authenticated: false,
        source: "daemon",
        message: "The local helper is running, but ChatGPT status is not available yet.",
      };
    }
    if (!res.ok) {
      const raw = await res.text();
      return {
        installed: false,
        authenticated: false,
        source: "daemon",
        message: raw.slice(0, 280) || `Helper returned ${res.status}.`,
      };
    }
    const json = (await res.json()) as CodexStatus;
    return fromStatus(
      {
        installed: Boolean(json.installed),
        authenticated: Boolean(json.authenticated),
        message: json.message,
        authMethod: json.authMethod,
        plan: json.plan,
        partner: json.partner,
        partnerLabel: json.partnerLabel,
      },
      "daemon",
    );
  } catch {
    return {
      installed: false,
      authenticated: false,
      source: "none",
      message: "Could not reach the local Hearth helper. Open the desktop app, or start it on this computer.",
    };
  }
}

export async function probeCodexStatus(): Promise<CodexProbe> {
  return platform().ai.status();
}

export async function fetchAgentProviders(): Promise<HearthProviderInfo[] | undefined> {
  const endpoint = await resolveAgentEndpoint();
  if (!endpoint) return undefined;
  const client = getSharedAgentClient();
  client.connect(endpoint);
  try {
    // Ask the host to look again (it otherwise reports what it found at
    // startup). Sign-in checks can take many seconds on a cold Windows start.
    const ready = await requestAgentReady(client, 40_000, { type: "provider.refresh", provider: "codex" });
    return ready?.providers;
  } catch {
    return undefined;
  }
}

/**
 * Start sign-in for any design provider (ChatGPT, Claude, Cursor, …) through
 * the running agent host, so the onboarding step can offer whoever is
 * installed — not just ChatGPT. Falls back to the desktop helper for ChatGPT
 * when the agent endpoint is not reachable.
 */
export async function startProviderLogin(provider: StudioProviderId = "codex"): Promise<CodexProbe> {
  // People sign in to ChatGPT; the model picker's "Codex" name is not theirs.
  const label = provider === "codex" ? "ChatGPT" : (PROVIDER_LABELS[provider] ?? "your AI");
  const endpoint = await resolveAgentEndpoint();
  if (!endpoint) {
    // Only ChatGPT has a desktop login helper. Other providers sign in
    // through their own CLI / browser flow via the agent host.
    if (provider === "codex") return platform().ai.signIn();
    return {
      installed: true,
      authenticated: false,
      source: probeSource(),
      message: `Open the local Hearth service on this computer, then connect ${label}.`,
    };
  }
  const client = getSharedAgentClient();
  client.connect(endpoint);
  try {
    const ready = await requestAgentReady(client, 8_000);
    const alreadyConnected = ready ? providerProbeFromReady(ready, provider) : undefined;
    if (alreadyConnected) return alreadyConnected;
    const pending = waitForAgentEvent(
      client,
      (event) =>
        (provider === "codex" && event.type === "host.auth.changed" && event.authenticated) ||
        (event.type === "host.ready" && Boolean(providerProbeFromReady(event, provider))) ||
        event.type === "host.login.pending",
      12_000,
    );
    await client.sendWhenReady({ type: "auth.login", method: "chatgpt", provider });
    const event = await pending;
    const connected = event?.type === "host.ready" ? providerProbeFromReady(event, provider) : undefined;
    if (connected) return connected;
    if (provider === "codex" && event?.type === "host.auth.changed" && event.authenticated) {
      return {
        installed: true,
        authenticated: true,
        authMethod: event.authMethod,
        source: probeSource(),
        message: `${label} is signed in.`,
      };
    }
    if (event?.type === "host.login.pending") {
      // so every provider gets a next step
      if (event.authUrl) platform().ai.showSignInPage(event.authUrl);
      return {
        installed: true,
        authenticated: false,
        source: probeSource(),
        message: event.userCode
          ? `Enter ${event.userCode} on the sign-in page, then refresh.`
          : `Finish sign-in for ${label} in the browser that opened, then refresh.`,
      };
    }
    // Nothing answered: no sign-in page opened (e.g. ChatGPT is still being set
    // up on first launch). Never tell someone to finish in a browser that isn't there.
    return {
      installed: true,
      authenticated: false,
      source: probeSource(),
      message: `${label} is still getting ready on this computer. Try again in a moment.`,
    };
  } catch (err) {
    return {
      installed: true,
      authenticated: false,
      source: probeSource(),
      message: err instanceof Error ? err.message : `${label} sign-in did not start.`,
    };
  }
}

function probeSource(): CodexProbe["source"] {
  return platform().ai.source;
}

async function requestAgentReady(
  client: ReturnType<typeof getSharedAgentClient>,
  ms: number,
  command: Extract<AgentCommand, { type: "models.list" | "provider.refresh" }> = { type: "models.list" },
): Promise<Extract<AgentEvent, { type: "host.ready" }> | undefined> {
  const readyWait = waitForAgentEvent(client, (event) => event.type === "host.ready", ms);
  await client.sendWhenReady(command);
  const event = await readyWait;
  return event?.type === "host.ready" ? event : undefined;
}

function providerProbeFromReady(
  ready: Extract<AgentEvent, { type: "host.ready" }>,
  provider: StudioProviderId,
): CodexProbe | undefined {
  if (provider === "codex") {
    if (!ready.account.authenticated) return undefined;
    return fromStatus(ready.account, probeSource());
  }
  const status = ready.providers?.find((candidate) => candidate.id === provider);
  if (!status?.authenticated) return undefined;
  return {
    installed: status.installed,
    authenticated: true,
    authMethod: "chatgpt",
    partner: status.id,
    partnerLabel: status.label,
    source: probeSource(),
    message: `${status.label} is signed in.`,
  };
}

function waitForAgentEvent(
  client: ReturnType<typeof getSharedAgentClient>,
  match: (event: AgentEvent) => boolean,
  ms: number,
): Promise<AgentEvent | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      off();
      resolve(undefined);
    }, ms);
    const off = client.onEvent((event) => {
      if (!match(event)) return;
      clearTimeout(timer);
      off();
      resolve(event);
    });
  });
}

export function describeCodex(probe: CodexProbe): string {
  const name = probe.partnerLabel?.trim();
  if (probe.authenticated) {
    return name ? `${name} is signed in.` : "Your AI is signed in.";
  }
  if (probe.installed) {
    return probe.message ?? (name ? `${name} is installed but not signed in.` : "An AI is installed but not signed in.");
  }
  return probe.message ?? UNAVAILABLE.message!;
}
