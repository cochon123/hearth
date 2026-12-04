import { describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "@/agent/contracts";
import {
  AcpDesignSession,
  acpModels, acpSpawnArgs, ACP_CLIENT_CAPABILITIES, acpTextItemId, effortsFromAcpConfig,
  matchAcpConfigValue, matchAcpEffortValue, mergePartnerCatalog, nativeAcpModelId,
} from "./acp-design-adapter";

describe("ACP session requests", () => {
  it("does not send a prompt after Stop while the model is being set", async () => {
    const events: AgentEvent[] = [];
    const session = new AcpDesignSession({
      provider: "grok", threadId: "th_1", scratch: "", onEvent: (event) => events.push(event), onModels: () => undefined,
    });
    let releaseConfig!: () => void;
    const config = new Promise<void>((resolve) => { releaseConfig = resolve; });
    const request = vi.fn(async (method: string) => {
      if (method === "session/set_model") await config;
      return { stopReason: "end_turn" };
    });
    const inner = session as unknown as { client: { request: typeof request; notify: () => void }; sessionId: string };
    inner.client = { request, notify: () => undefined };
    inner.sessionId = "session";
    const prompt = session.prompt("tu_1", { model: "grok::grok-4.7", effort: "high" }, [], "House context", "");
    expect(request.mock.calls.map(([method]) => method)).toEqual(["session/set_model"]);
    const stop = session.interrupt();
    releaseConfig();
    await Promise.all([prompt, stop]);

    expect(request.mock.calls.map(([method]) => method)).toEqual(["session/set_model"]);
    expect(events.filter((event) => event.type === "turn.completed")).toEqual([expect.objectContaining({ status: "interrupted" })]);
  });

  it("offers Grok's browser login after cached sign-in fails only on explicit Connect", async () => {
    const session = new AcpDesignSession({
      provider: "grok", threadId: "catalog", scratch: "", onEvent: () => undefined, onModels: () => undefined,
    });
    const request = vi.fn(async (_method: string, params: { methodId: string }) => {
      if (params.methodId === "cached_token") throw new Error("Not signed in.");
    });
    const inner = session as unknown as {
      client: { request: typeof request };
      authenticate(init: { authMethods: { id: string }[] }, login: boolean): Promise<void>;
    };
    inner.client = { request };
    const init = { authMethods: [{ id: "cached_token" }, { id: "grok.com" }] };
    vi.stubEnv("XAI_API_KEY", undefined);
    try {
      await expect(inner.authenticate(init, false)).rejects.toThrow("Not signed in.");
      expect(request.mock.calls.map(([, params]) => params.methodId)).toEqual(["cached_token"]);
      request.mockClear();
      await inner.authenticate(init, true);
      expect(request.mock.calls.map(([, params]) => params.methodId)).toEqual(["cached_token", "grok.com"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("ACP provider normalization", () => {
  it("uses the same native entrypoints as T3 Code", () => {
    expect(acpSpawnArgs("cursor")).toEqual(["acp"]);
    expect(acpSpawnArgs("opencode")).toEqual(["acp"]);
    expect(acpSpawnArgs("grok")).toEqual(["agent", "stdio"]);
  });

  it("reads account-specific models advertised during initialization", () => {
    expect(acpModels("cursor", {
      _meta: {
        modelState: {
          currentModelId: "composer-2",
          availableModels: [
            { modelId: "composer-2", name: "Composer 2", description: "Fast" },
            { modelId: "sonnet", name: "Sonnet" },
          ],
        },
      },
    })).toMatchObject([
      { id: "cursor::composer-2", provider: "cursor", displayName: "Composer 2", isDefault: true },
      { id: "cursor::sonnet", provider: "cursor", displayName: "Sonnet", isDefault: false },
    ]);
  });

  it("reads parameterized model options from session setup", () => {
    expect(acpModels("cursor", {
      configOptions: [{
        id: "model",
        category: "model",
        currentValue: "auto",
        options: [{ value: "auto", name: "Auto" }, { value: "opus", name: "Opus" }],
      }],
    }).map((model) => model.id)).toEqual(["cursor::auto", "cursor::opus"]);
  });

  it("asks Cursor for the parameterized model picker", () => {
    expect(ACP_CLIENT_CAPABILITIES._meta.parameterizedModelPicker).toBe(true);
  });

  it("reads Cursor list_available_models including per-model effort", () => {
    const models = acpModels("cursor", {
      models: [
        { value: "default", name: "Auto" },
        {
          value: "cursor-grok-4.6",
          name: "Cursor Grok 4.6",
          configOptions: [{
            id: "reasoning",
            name: "Reasoning",
            category: "thought_level",
            type: "select",
            currentValue: "low",
            options: [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }],
          }],
        },
        { value: "composer-2", name: "Composer 2.5" },
      ],
    });
    expect(models.map((model) => ({ id: model.id, displayName: model.displayName, efforts: model.efforts, isDefault: model.isDefault }))).toEqual([
      { id: "cursor::default", displayName: "Auto", efforts: [], isDefault: true },
      { id: "cursor::cursor-grok-4.6", displayName: "Cursor Grok 4.6", efforts: ["low", "medium"], isDefault: false },
      { id: "cursor::composer-2", displayName: "Composer 2.5", efforts: [], isDefault: false },
    ]);
    expect(acpModels("cursor", { models: [{ value: "grok-4.6" }] })[0]?.displayName).toBe("Grok 4.6");
    expect(acpModels("cursor", { models: [{ value: "grok-4.6", name: "Cursor Grok 4.6" }] })[0]?.id).toBe("cursor::grok-4.6");
    expect(nativeAcpModelId("cursor-grok-4.6[fast]")).toBe("cursor-grok-4.6");
    expect(nativeAcpModelId("cursor::grok-4.6")).toBe("grok-4.6");
    expect(nativeAcpModelId("cursor::cursor-grok-4.6[fast]")).toBe("cursor-grok-4.6");
    expect(nativeAcpModelId("grok-4.6[effort=high,fast=true]")).toBe("grok-4.6");
    expect(matchAcpConfigValue({
      options: [{ value: "grok-4.6", name: "Cursor Grok 4.6" }, { value: "composer-2.5", name: "Composer 2.5" }],
    }, "cursor-grok-4.6", "cursor")).toBe("grok-4.6");
    expect(matchAcpConfigValue({
      options: [{ value: "grok-4.6", name: "Cursor Grok 4.6" }],
    }, "cursor::grok-4.6", "cursor")).toBe("grok-4.6");
    expect(matchAcpEffortValue({
      options: [{ value: "low", name: "Low" }, { value: "high", name: "High" }, { value: "xhigh", name: "Extra High" }],
    }, "high")).toBe("high");
    expect(effortsFromAcpConfig([{ id: "reasoning", type: "select", options: [{ value: "xhigh", name: "Extra High" }] }]).efforts).toEqual(["xhigh"]);
    expect(effortsFromAcpConfig([
      { id: "thinking", category: "thought_level", type: "select", currentValue: true, options: [{ value: "true" }, { value: "false" }] },
      { id: "effort", category: "thought_level", type: "select", currentValue: "high", options: [{ value: "low" }, { value: "high" }] },
    ])).toEqual({ efforts: ["low", "high"], defaultEffort: "high" });
    expect(effortsFromAcpConfig([{
      id: "reasoning",
      type: "select",
      currentValue: true,
      options: [{ value: "true" }, { value: "medium", name: "Medium" }],
    }])).toEqual({ efforts: ["medium"], defaultEffort: "medium" });
  });

  it("puts session effort on the current model so reasoning stays changeable", () => {
    const models = acpModels("cursor", {
      configOptions: [
        {
          id: "model",
          category: "model",
          currentValue: "grok-4.6",
          options: [
            { value: "grok-4.6", name: "Cursor Grok 4.6" },
            { value: "composer-2.5", name: "Composer 2.5" },
          ],
        },
        {
          id: "effort",
          category: "thought_level",
          type: "select",
          currentValue: "low",
          options: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
            { value: "xhigh", name: "Extra High" },
          ],
        },
      ],
    });
    expect(models.find((model) => model.id === "cursor::grok-4.6")).toMatchObject({
      efforts: ["low", "medium", "high", "xhigh"],
      defaultEffort: "low",
    });
    expect(models.find((model) => model.id === "cursor::composer-2.5")?.efforts).toEqual([]);
  });

  it("keeps discovered effort when a later session snapshot omits it", () => {
    const discovered = acpModels("cursor", {
      models: [{
        value: "grok-4.6",
        name: "Cursor Grok 4.6",
        configOptions: [{
          id: "effort",
          type: "select",
          options: [{ value: "low" }, { value: "high" }],
        }],
      }],
    });
    const session = acpModels("cursor", {
      configOptions: [{
        id: "model",
        category: "model",
        currentValue: "grok-4.6",
        options: [{ value: "grok-4.6", name: "Cursor Grok 4.6" }],
      }],
    });
    expect(session[0]?.efforts).toEqual([]);
    expect(mergePartnerCatalog(discovered, session)[0]?.efforts).toEqual(["low", "high"]);
  });
});

describe("ACP message rotation", () => {
  it("sends hidden reference images to the provider without adding a visible user bubble", async () => {
    const events: AgentEvent[] = [];
    const session = new AcpDesignSession({
      provider: "cursor",
      threadId: "th_hidden_image",
      scratch: "/tmp/hearth-acp-hidden-image",
      onEvent: (event) => events.push(event),
      onModels: () => undefined,
    });
    const requests: { method: string; params: Record<string, unknown> }[] = [];
    const internals = session as unknown as {
      client: { request: (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>> };
      sessionId: string;
      applySessionConfig: () => Promise<void>;
    };
    internals.client = {
      request: async (method, params) => {
        requests.push({ method, params });
        return { stopReason: "end_turn" };
      },
    };
    internals.sessionId = "session_1";
    internals.applySessionConfig = async () => undefined;
    const visibleParts = [{ type: "text" as const, text: "Design the home shown in the reference" }];
    const image = { type: "image" as const, dataUrl: "data:image/png;base64,AA==", name: "site.png", mime: "image/png" as const, bytes: 1 };

    await session.prompt(
      "tu_hidden_image",
      { model: "cursor::grok-4.6", effort: "medium" },
      visibleParts,
      "house snapshot",
      "Design carefully.",
      [image],
    );

    const prompt = requests.find((request) => request.method === "session/prompt")?.params.prompt as Record<string, unknown>[];
    expect(prompt).toContainEqual({ type: "image", data: "AA==", mimeType: "image/png" });
    const userMessage = events.find((event) => event.type === "item.started" && event.item.type === "userMessage");
    expect(userMessage?.type === "item.started" && userMessage.item.type === "userMessage" ? userMessage.item.parts : null).toEqual(visibleParts);
  });

  it("keeps the first stretch on the stable id and numbers later ones", () => {
    expect(acpTextItemId("tu_1", 0)).toBe("msg_tu_1");
    expect(acpTextItemId("tu_1", 1)).toBe("msg_tu_1_p2");
    expect(acpTextItemId("tu_1", 2)).toBe("msg_tu_1_p3");
  });

  it("seals narration into its own message when a tool call starts", () => {
    const events: AgentEvent[] = [];
    const session = new AcpDesignSession({
      provider: "cursor",
      threadId: "th_test",
      scratch: "/tmp/hearth-acp-test",
      onEvent: (event) => events.push(event),
      onModels: () => undefined,
    });
    const inner = session as unknown as {
      active: { turnId: string; items: string; started: number; text: string; reasoning: string; interrupted: boolean; part: number };
      update: (params: unknown) => void;
    };
    inner.active = { turnId: "tu_1", items: "tu_1", started: 1, text: "", reasoning: "", interrupted: false, part: 0 };
    const chunk = (text: string) => inner.update({ update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } });
    chunk("I'll start with the lift. ");
    inner.update({ update: { sessionUpdate: "tool_call", toolCallId: "call_1", title: "Lift" } });
    chunk("The tower is now safe.");

    const completed = events.filter((event) => event.type === "item.completed");
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({
      type: "item.completed",
      item: { type: "agentMessage", id: "msg_tu_1", text: "I'll start with the lift. " },
    });
    const started = events.filter((event) => event.type === "item.started");
    expect(started.map((event) => event.type === "item.started" ? event.item.id : "")).toEqual([
      "msg_tu_1",
      "msg_tu_1_p2",
    ]);
    const deltas = events.filter((event) => event.type === "item.delta");
    expect(deltas.at(-1)).toMatchObject({ type: "item.delta", itemId: "msg_tu_1_p2", delta: "The tower is now safe." });
  });

  it("stays silent when tools run before any text arrives", () => {
    const events: AgentEvent[] = [];
    const session = new AcpDesignSession({
      provider: "cursor",
      threadId: "th_test",
      scratch: "/tmp/hearth-acp-test",
      onEvent: (event) => events.push(event),
      onModels: () => undefined,
    });
    const inner = session as unknown as {
      active: { turnId: string; items: string; started: number; text: string; reasoning: string; interrupted: boolean; part: number };
      update: (params: unknown) => void;
    };
    inner.active = { turnId: "tu_1", items: "tu_1", started: 1, text: "", reasoning: "", interrupted: false, part: 0 };
    inner.update({ update: { sessionUpdate: "tool_call", toolCallId: "call_1" } });
    inner.update({ update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } } });
    expect(events.some((event) => event.type === "item.completed")).toBe(false);
    expect(events.filter((event) => event.type === "item.started")).toHaveLength(1);
  });
});
