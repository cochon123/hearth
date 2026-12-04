import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentCommand, AgentEvent } from "@/agent/contracts";
import { mergeAgentProviders } from "./account";
import { startProviderLogin } from "./codex";

const harness = vi.hoisted(() => {
  const listeners = new Set<(event: AgentEvent) => void>();
  const sent: AgentCommand[] = [];
  let initialReady: Extract<AgentEvent, { type: "host.ready" }>;
  let loginReady: Extract<AgentEvent, { type: "host.ready" }>;
  const emit = (event: AgentEvent) => {
    for (const listener of [...listeners]) listener(event);
  };
  const client = {
    connect: vi.fn(),
    onEvent: vi.fn((listener: (event: AgentEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    sendWhenReady: vi.fn(async (command: AgentCommand) => {
      sent.push(command);
      queueMicrotask(() => emit(command.type === "auth.login" ? loginReady : initialReady));
    }),
  };
  return {
    client,
    listeners,
    sent,
    setReady(
      initial: Extract<AgentEvent, { type: "host.ready" }>,
      afterLogin: Extract<AgentEvent, { type: "host.ready" }>,
    ) {
      initialReady = initial;
      loginReady = afterLogin;
    },
  };
});

vi.mock("@/agent/client/agent-client", () => ({
  getSharedAgentClient: () => harness.client,
}));

vi.mock("@/agent/client/endpoint", () => ({
  discoverLocalAgentEndpoint: vi.fn(async () => undefined),
  resolveAgentEndpoint: vi.fn(async () => ({ url: "ws://127.0.0.1/agent", token: "test" })),
}));


function ready(claudeAuthenticated: boolean): Extract<AgentEvent, { type: "host.ready" }> {
  return {
    type: "host.ready",
    account: { installed: true, authenticated: true, authMethod: "chatgpt" },
    models: [],
    providers: [
      { id: "codex", label: "Codex", installed: true, authenticated: true, status: "ready" },
      {
        id: "claude",
        label: "Claude",
        installed: true,
        authenticated: claudeAuthenticated,
        status: claudeAuthenticated ? "ready" : "setup",
      },
    ],
    version: "test",
  };
}

describe("provider login", () => {
  beforeEach(() => {
    harness.listeners.clear();
    harness.sent.length = 0;
    harness.client.connect.mockClear();
    harness.client.onEvent.mockClear();
    harness.client.sendWhenReady.mockClear();
    harness.setReady(ready(false), ready(true));
  });

  it("connects the requested provider even when ChatGPT is already connected", async () => {
    const result = await startProviderLogin("claude");

    expect(harness.sent).toContainEqual({ type: "auth.login", method: "chatgpt", provider: "claude" });
    expect(result).toMatchObject({
      installed: true,
      authenticated: true,
      partner: "claude",
      partnerLabel: "Claude",
    });
  });

  it("accepts provider login completion reported by a host snapshot", async () => {
    const result = await startProviderLogin("claude");

    expect(result.authenticated).toBe(true);
    expect(result.message).toBe("Claude is signed in.");
  });
});

describe("account provider snapshots", () => {
  it("replaces stale probe authentication with the running host state", () => {
    const settings = mergeAgentProviders(
      {
        mode: "machine",
        provider: "auto",
        selected: "codex",
        partners: [
          { id: "codex", label: "ChatGPT", installed: true, authenticated: true, canDesign: true },
          { id: "grok", label: "Grok", installed: true, authenticated: false, canDesign: true },
        ],
      },
      [
        { id: "codex", label: "Codex", installed: true, authenticated: true, status: "ready" },
        { id: "grok", label: "Grok", installed: true, authenticated: true, status: "ready" },
      ],
    );

    expect(settings.partners.find((partner) => partner.id === "grok")?.authenticated).toBe(true);
    expect(settings.partners.find((partner) => partner.id === "codex")?.label).toBe("ChatGPT");
    expect(settings.selected).toBe("codex");
  });

  it("keeps a partner this computer found when the host looked before it was ready", () => {
    const settings = mergeAgentProviders(
      {
        mode: "machine",
        provider: "auto",
        selected: "codex",
        partners: [
          { id: "codex", label: "ChatGPT", installed: true, authenticated: true, canDesign: true },
          { id: "claude", label: "Claude", installed: true, authenticated: true, canDesign: true },
        ],
      },
      [
        { id: "codex", label: "Codex", installed: false, authenticated: false, status: "unavailable" },
        { id: "claude", label: "Claude", installed: false, authenticated: false, status: "unavailable" },
      ],
    );

    expect(settings.partners.find((partner) => partner.id === "codex")).toMatchObject({ installed: true, authenticated: true });
    expect(settings.partners.find((partner) => partner.id === "claude")).toMatchObject({ installed: true, authenticated: true });
  });
});
