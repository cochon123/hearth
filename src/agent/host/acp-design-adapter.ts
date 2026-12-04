import path from "node:path";
import { providerEnv } from "./provider-env";
import fs from "node:fs";
import type { AgentEvent, AgentSettings, HearthModelInfo, UserInputPart } from "@/agent/contracts";
import { humanizeModelSlug, parseProviderModel, providerModelId, stripModelParams, type StudioProviderId } from "@/agent/providers";
import { spawnArgv } from "@/cli/spawn-cli";
import { attachedFileText, wrapHouseContext } from "@/agent/prompt";
import { CodexAppServerClient } from "./codex-client";
import { resolvePartnerBinary } from "./studio-providers";
import { mcpBridgeServer } from "./mcp-bridge";

export type AcpProvider = Exclude<StudioProviderId, "codex" | "claude">;
type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue {
  return value && typeof value === "object" ? value as RecordValue : {};
}
function rows(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.map(record) : [];
}

/** T3 Code's Cursor probe sends this so `cursor/list_available_models` returns the full picker. */
export const ACP_CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
  _meta: { parameterizedModelPicker: true },
};

/** Spawn arguments taken from T3 Code's ACP adapters (licenses/T3-Code.txt). */
export function acpSpawnArgs(provider: AcpProvider): string[] {
  switch (provider) {
    case "cursor": return ["acp"];
    case "grok": return ["agent", "stdio"];
    case "opencode": return ["acp"];
    case "antigravity": return process.platform === "linux" ? ["--uid="] : [];
  }
}

export function nativeAcpModelId(model: string): string {
  const native = stripModelParams(parseProviderModel(model.trim()).model);
  return native && native.length > 0 ? native : "default";
}

/** Map a Hearth selection onto a value the agent actually advertised. */
export function matchAcpConfigValue(
  option: RecordValue,
  requested: string,
  provider?: StudioProviderId,
): string | undefined {
  const want = nativeAcpModelId(requested).toLowerCase();
  if (!want) return undefined;
  const values = flattenSelect(option).map((entry) => String(entry.value ?? "")).filter(Boolean);
  const candidates = [want];
  if (provider && want.startsWith(`${provider}-`)) candidates.push(want.slice(provider.length + 1));
  else if (provider) candidates.push(`${provider}-${want}`);
  for (const candidate of candidates) {
    const hit = values.find((value) => nativeAcpModelId(value).toLowerCase() === candidate);
    if (hit) return hit;
  }
  return undefined;
}

export function matchAcpEffortValue(option: RecordValue, effort: string): string | undefined {
  const want = normalizeEffort(effort);
  if (!want) return undefined;
  for (const entry of flattenSelect(option)) {
    const value = String(entry.value ?? "");
    if (normalizeEffort(value) === want || normalizeEffort(String(entry.name ?? "")) === want) return value;
  }
  return undefined;
}

function flattenSelect(option: RecordValue): RecordValue[] {
  const out: RecordValue[] = [];
  for (const entry of rows(option.options)) {
    if (typeof entry.value === "string") out.push(entry);
    else out.push(...rows(entry.options));
  }
  return out;
}

function normalizeEffort(value: string): string | undefined {
  const id = value.trim().toLowerCase();
  if (!id || id === "true" || id === "false" || id === "ultrathink" || id === "ultracode") return undefined;
  if (id === "extra-high" || id === "extra_high" || id === "extra high" || id === "x-high") return "xhigh";
  return id;
}

function findEffortConfig(configOptions: unknown): RecordValue | undefined {
  const candidates = rows(configOptions).filter((option) => {
    if (option.type && option.type !== "select") return false;
    const id = String(option.id ?? "").toLowerCase();
    const name = String(option.name ?? "").toLowerCase();
    const category = String(option.category ?? "").toLowerCase();
    return id === "effort" || id === "reasoning" || name.includes("effort") || name.includes("reasoning") || category === "thought_level";
  });
  return candidates.find((option) => {
    const id = String(option.id ?? "").toLowerCase();
    return id === "effort" || id === "reasoning";
  }) ?? candidates.find((option) => flattenSelect(option).some((entry) => normalizeEffort(String(entry.value ?? ""))))
    ?? candidates[0];
}

export function effortsFromAcpConfig(configOptions: unknown): { efforts: string[]; defaultEffort: string } {
  const effort = findEffortConfig(configOptions);
  if (!effort) return { efforts: [], defaultEffort: "" };
  const efforts = flattenSelect(effort).flatMap((entry) => {
    const normalized = normalizeEffort(String(entry.value ?? ""));
    return normalized ? [normalized] : [];
  });
  const currentValue = effort.currentValue;
  const current = typeof currentValue === "string" ? normalizeEffort(currentValue) ?? "" : "";
  return {
    efforts,
    defaultEffort: efforts.includes(current) ? current : efforts.includes("medium") ? "medium" : efforts[0] ?? "",
  };
}

function catalogRow(
  provider: StudioProviderId,
  slug: string,
  model: RecordValue,
  current: string | undefined,
): HearthModelInfo[] {
  const native = stripModelParams(slug);
  if (!native) return [];
  const { efforts, defaultEffort } = effortsFromAcpConfig(model.configOptions);
  const rawName = String(model.name ?? "").trim();
  const slugLike = rawName === rawName.toLowerCase() && /[-_/]/.test(rawName);
  const displayName = rawName && !slugLike ? rawName : humanizeModelSlug(native);
  const currentNative = stripModelParams(String(current ?? ""));
  return [{
    id: providerModelId(provider, native),
    provider,
    displayName,
    description: String(model.description ?? ""),
    efforts,
    defaultEffort,
    supportsImages: true,
    hidden: false,
    isDefault: native === currentNative || native === "default",
  }];
}

function applySessionEffort(
  models: HearthModelInfo[],
  configOptions: unknown,
  current: string,
): HearthModelInfo[] {
  const { efforts, defaultEffort } = effortsFromAcpConfig(configOptions);
  if (!efforts.length) return models;
  const currentNative = stripModelParams(current);
  return models.map((model) => {
    if (model.efforts.length) return model;
    const native = stripModelParams(parseProviderModel(model.id).model);
    if (currentNative ? native !== currentNative : !model.isDefault) return model;
    return { ...model, efforts, defaultEffort: defaultEffort || model.defaultEffort };
  });
}

/** Session snapshots omit per-model effort; keep the list discovered at sign-in. */
export function mergePartnerCatalog(previous: HearthModelInfo[], incoming: HearthModelInfo[]): HearthModelInfo[] {
  if (!incoming.length) return previous;
  if (!previous.length) return incoming;
  const prevById = new Map(previous.map((model) => [model.id, model]));
  return incoming.map((model) => {
    const prev = prevById.get(model.id);
    if (!prev) return model;
    return {
      ...prev,
      ...model,
      displayName: model.displayName.trim() ? model.displayName : prev.displayName,
      description: model.description || prev.description,
      efforts: model.efforts.length ? model.efforts : prev.efforts,
      defaultEffort: model.defaultEffort || prev.defaultEffort,
    };
  });
}

export function acpModels(provider: StudioProviderId, response: unknown): HearthModelInfo[] {
  const result = record(response);
  const listed = Array.isArray(result.models) ? rows(result.models) : [];
  if (listed.some((model) => typeof model.value === "string" || typeof model.modelId === "string")) {
    return applySessionEffort(listed.flatMap((model) => {
      const slug = typeof model.value === "string" ? model.value : String(model.modelId ?? "");
      return catalogRow(provider, slug, model, typeof model.value === "string" ? undefined : String(record(result.models).currentModelId ?? ""));
    }), result.configOptions, "");
  }
  const state = record(result.models ?? record(result._meta).modelState);
  const config = rows(result.configOptions).find((option) => option.category === "model" || option.id === "model");
  const models = rows(state.availableModels);
  if (!models.length && config) {
    for (const option of rows(config.options)) {
      for (const model of Array.isArray(option.options) ? rows(option.options) : [option]) {
        models.push({ modelId: model.value, name: model.name, configOptions: model.configOptions });
      }
    }
  }
  const current = String(state.currentModelId ?? config?.currentValue ?? "");
  return applySessionEffort(models.flatMap((model) => {
    const slug = typeof model.modelId === "string" ? model.modelId : typeof model.value === "string" ? model.value : "";
    return catalogRow(provider, slug, model, current);
  }), result.configOptions, current);
}

export async function discoverAcpModels(input: {
  provider: AcpProvider;
  scratch: string;
  login?: boolean;
  onAuthUrl?: (url: string) => void;
}): Promise<HearthModelInfo[]> {
  const session = new AcpDesignSession({
    provider: input.provider,
    threadId: "catalog",
    scratch: input.scratch,
    onEvent: () => undefined,
    onModels: () => undefined,
    onAuthUrl: input.onAuthUrl,
  });
  try {
    return await session.discover(input.login);
  } finally {
    session.stop();
  }
}

/** One assistant message per stretch of text between tool calls. The provider
 *  streams narration and the final answer through a single channel, so without
 *  rotation the whole turn reads as one message starting with stale planning
 *  talk. Rotating seals each stretch as its own message: earlier stretches
 *  fold into "Worked for", the last one shows. */
export function acpTextItemId(turnId: string, part: number): string {
  return part > 0 ? `msg_${turnId}_p${part + 1}` : `msg_${turnId}`;
}

export class AcpDesignSession {
  private client: CodexAppServerClient | undefined;
  private initializing: Promise<RecordValue> | undefined;
  private initialized: RecordValue | undefined;
  private sessionId: string | undefined;
  private setup: RecordValue = {};
  /** `items` names this pass's messages; a later pass on the same turn needs its own. */
  private active: { turnId: string; items: string; started: number; text: string; reasoning: string; interrupted: boolean; part: number;
    /** Cut short so the next prompt carries a steering message. */
    steered?: boolean;
    stop?: { done: Promise<void>; finish: () => void; timer: ReturnType<typeof setTimeout> } } | undefined;
  private pendingQuestions = new Map<string, (answer: Record<string, { answers: string[] }>) => void>();
  private stopped = false;

  constructor(private readonly options: {
    provider: AcpProvider;
    threadId: string;
    scratch: string;
    mcpUrl?: string;
    token?: string;
    onEvent: (event: AgentEvent) => void;
    onModels: (models: HearthModelInfo[]) => void;
    onAuthUrl?: (url: string) => void;
    /**
     * A session for a one-shot (a title, a picture review), not a design: it is given no house tools, every permission the program asks for is refused (nobody is asked), and a program that has a mode that only reads
     * (`ask`, or `plan`) is put in it. What a program's own tools can read of the empty folder it is run in is all it can do.
     */
    readOnly?: boolean;
  }) {}

  get closed(): boolean { return this.stopped || this.client?.isClosed === true; }

  async initialize(): Promise<RecordValue> {
    if (this.initialized) return this.initialized;
    if (this.initializing) return this.initializing;
    this.initializing = this.connect();
    try { return await this.initializing; } finally { this.initializing = undefined; }
  }

  private async connect(): Promise<RecordValue> {
    const bin = resolvePartnerBinary(this.options.provider);
    if (!bin) throw new Error(`${this.options.provider} is not installed on this computer.`);
    fs.mkdirSync(this.options.scratch, { recursive: true });
    const env = providerEnv();
    if (this.options.provider === "antigravity") {
      env.ANTIGRAVITY_HARNESS_PATH ??= path.join(path.dirname(bin), process.platform === "win32" ? "localharness_external.exe" : "localharness_external");
    }
    this.client = new CodexAppServerClient(spawnArgv(bin, acpSpawnArgs(this.options.provider), {
      cwd: this.options.scratch, env, stdio: ["pipe", "pipe", "pipe"],
    }), true);
    this.client.onNotification("session/update", (params) => this.update(params));
    this.client.onNotification("stderr", (text) => {
      const url = String(text).match(/https?:\/\/[^\s<>"']+/)?.[0];
      if (url && this.options.onAuthUrl) this.options.onAuthUrl(url);
    });
    this.client.onServerRequest("session/request_permission", async (params) => this.permission(params));
    const result = await this.client.request<RecordValue>("initialize", {
      protocolVersion: 1,
      clientCapabilities: ACP_CLIENT_CAPABILITIES,
      clientInfo: { name: "hearth", title: "Hearth", version: "0.1.0" },
    });
    if (this.stopped) throw new Error("Connection cancelled.");
    this.initialized = result;
    const models = acpModels(this.options.provider, result);
    if (models.length) this.options.onModels(models);
    return result;
  }

  private async authenticate(init: RecordValue, login: boolean): Promise<void> {
    const methods = rows(init.authMethods);
    const preferred = this.options.provider === "cursor" ? "cursor_login"
      : this.options.provider === "grok" ? (process.env.XAI_API_KEY ? "xai.api_key" : "cached_token")
      : this.options.provider === "antigravity" ? (process.env.GEMINI_API_KEY ? "gemini-api-key" : "oauth-personal") : undefined;
    if (preferred && (methods.some((method) => method.id === preferred) || this.options.provider === "grok")) {
      try {
        await this.client!.request("authenticate", { methodId: preferred }, login && preferred !== "cached_token" ? 180_000 : 30_000);
      } catch (error) {
        if (this.options.provider !== "grok" || !login || !methods.some((method) => method.id === "grok.com")) throw error;
        await this.client!.request("authenticate", { methodId: "grok.com" }, 180_000);
      }
    } else if (login && methods.length) {
      await this.client!.request("authenticate", { methodId: methods[0]!.id }, 180_000);
    }
  }

  private mcpServers(): RecordValue[] {
    if (!this.options.mcpUrl || !this.options.token) return [];
    const caps = record(record(this.initialized).agentCapabilities).mcpCapabilities;
    if (record(caps).http) {
      return [{
        type: "http",
        name: "hearth",
        url: this.options.mcpUrl,
        headers: [{ name: "Authorization", value: `Bearer ${this.options.token}` }],
      }];
    }
    const server = mcpBridgeServer(this.options.scratch, this.options.mcpUrl, this.options.token);
    const env = Object.entries(server.env).map(([name, value]) => ({ name, value }));
    return [{ name: "hearth", command: server.command, args: server.args, env }];
  }

  private async openSession(resumeId?: string): Promise<void> {
    const init = this.initialized ?? {};
    const params = { cwd: this.options.scratch, mcpServers: this.mcpServers() };
    if (resumeId) {
      const capabilities = record(record(init.agentCapabilities).sessionCapabilities);
      const method = capabilities.resume ? "session/resume" : "session/load";
      this.setup = await this.client!.request<RecordValue>(method, { ...params, sessionId: resumeId });
      this.sessionId = resumeId;
    } else {
      this.setup = await this.client!.request<RecordValue>("session/new", params);
      if (typeof this.setup.sessionId !== "string") throw new Error("The design partner did not open a conversation.");
      this.sessionId = this.setup.sessionId;
    }
    // An authoritative empty catalog must clear stale account access.
    if (this.setup.models || this.setup.configOptions) this.options.onModels(acpModels(this.options.provider, this.setup));
  }

  /** Catalog probe: never a login side-effect unless `login` is explicit. */
  async discover(login = false): Promise<HearthModelInfo[]> {
    const init = await this.initialize();
    await this.authenticate(init, login);
    if (this.options.provider === "cursor") {
      try {
        const listed = await this.client!.request("cursor/list_available_models", {}, 15_000);
        const models = acpModels("cursor", listed);
        if (models.length) {
          this.options.onModels(models);
          return models;
        }
      } catch {
        /* Older Cursor builds still advertise models on session/new. */
      }
    }
    await this.openSession();
    return acpModels(this.options.provider, this.setup);
  }

  async start(resumeId?: string, login = false): Promise<string> {
    const init = await this.initialize();
    await this.authenticate(init, login);
    await this.openSession(resumeId);
    if (this.options.readOnly) await this.readOnlyMode();
    return this.sessionId!;
  }

  /** The mode of the program that only reads, where it has one: `ask`, else `plan`. Modes that are not named so are left as they are. */
  private async readOnlyMode(): Promise<void> {
    const config = rows(this.setup.configOptions).find((option) => option.category === "mode" || option.id === "mode");
    if (config && typeof config.id === "string") {
      const values = flattenSelect(config).map((entry) => String(entry.value ?? ""));
      const value = ["ask", "plan"].map((wanted) => values.find((candidate) => candidate.toLowerCase() === wanted)).find(Boolean);
      if (value && String(config.currentValue ?? "") !== value) await this.setConfigOption(config.id, value);
      return;
    }
    const modes = rows(record(this.setup.modes).availableModes).map((mode) => String(mode.id ?? ""));
    const modeId = ["ask", "plan"].map((wanted) => modes.find((candidate) => candidate.toLowerCase() === wanted)).find(Boolean);
    if (modeId && String(record(this.setup.modes).currentModeId ?? "") !== modeId) await this.client!.request("session/set_mode", { sessionId: this.sessionId, modeId });
  }

  private async setConfigOption(configId: string, value: string): Promise<void> {
    if (!this.client || !this.sessionId || !configId) return;
    const result = await this.client.request<RecordValue>("session/set_config_option", {
      sessionId: this.sessionId, configId, value,
    });
    if (Array.isArray(result.configOptions)) {
      this.setup.configOptions = result.configOptions;
      this.options.onModels(acpModels(this.options.provider, this.setup));
    }
  }

  /** Cursor only accepts advertised select values; `session/set_model` returns Invalid params. */
  private async applySessionConfig(settings: AgentSettings): Promise<void> {
    const requested = nativeAcpModelId(settings.model);
    const modelConfig = rows(this.setup.configOptions).find((option) => option.category === "model" || option.id === "model");
    if (requested && requested !== "default" && requested !== "grok-build") {
      if (modelConfig && typeof modelConfig.id === "string") {
        const value = matchAcpConfigValue(modelConfig, requested, this.options.provider);
        if (value && String(modelConfig.currentValue ?? "") !== value) await this.setConfigOption(modelConfig.id, value);
      } else if (this.options.provider !== "cursor") {
        await this.client!.request("session/set_model", { sessionId: this.sessionId, modelId: requested });
      }
    }
    const effortConfig = findEffortConfig(this.setup.configOptions);
    const effortValue = effortConfig ? matchAcpEffortValue(effortConfig, settings.effort) : undefined;
    if (effortConfig && typeof effortConfig.id === "string" && effortValue && String(effortConfig.currentValue ?? "") !== effortValue) {
      await this.setConfigOption(effortConfig.id, effortValue);
    }
    this.options.onModels(acpModels(this.options.provider, this.setup));
  }

  async prompt(
    turnId: string,
    settings: AgentSettings,
    parts: UserInputPart[],
    context: string,
    instructions: string,
    contextImages: Extract<UserInputPart, { type: "image" }>[] = [],
    /** Set when the turn already started and shows its message: Hearth shows it before the session opens, and steering continues it. */
    continuation?: { itemScope: string; startedAt?: number },
  ): Promise<void> {
    if (!this.sessionId || !this.client) throw new Error("Open a conversation before starting a design.");
    if (this.active) throw new Error("Wait for the current design pass to finish.");
    this.active = { turnId, items: continuation?.itemScope ?? turnId, started: continuation?.startedAt ?? Date.now(),
      text: "", reasoning: "", interrupted: false, part: 0 };
    const active = this.active;
    if (!continuation) {
      this.options.onEvent({ type: "turn.started", threadId: this.options.threadId, turnId, atMs: active.started });
      this.options.onEvent({ type: "item.started", threadId: this.options.threadId, turnId, atMs: active.started, item: { type: "userMessage", id: `user_${turnId}`, parts } });
    }
    try {
      await this.applySessionConfig(settings);
      if (this.active !== active) return;
      if (active.interrupted) {
        this.finish("interrupted");
        return;
      }
      const prompt: RecordValue[] = [];
      const prelude = [instructions, wrapHouseContext(context)].filter(Boolean).join("\n\n");
      if (prelude) prompt.push({ type: "text", text: prelude });
      for (const part of [...parts, ...contextImages]) {
        if (part.type === "image") prompt.push({ type: "image", data: part.dataUrl.slice(part.dataUrl.indexOf(",") + 1), mimeType: part.mime });
        else prompt.push({ type: "text", text: part.type === "text" ? part.text : part.type === "file" ? attachedFileText(part) : `@${part.label}` });
      }
      const pending = this.client.request<RecordValue>("session/prompt", { sessionId: this.sessionId, prompt }, 30 * 60_000);
      // Steered while the prompt was still being prepared: the AI has it now, so cut it short.
      if (active.steered) this.cancel();
      const result = await pending;
      if (this.active !== active) return;
      this.finish(active.interrupted ? "interrupted" : active.steered || result.stopReason !== "cancelled" ? "completed" : "interrupted");
    } catch (error) {
      if (this.active !== active) return;
      if (active.steered && !active.interrupted) this.finish("completed");
      else this.finish(active.interrupted ? "interrupted" : "failed", this.closed
        ? "The design partner disconnected. Try again."
        : error instanceof Error ? error.message : "The design pass did not finish.");
    }
  }

  /** Steering: these AIs cannot read a message mid-pass, so the pass ends early and the
   *  next prompt, in the same turn, carries the message. False when no pass is running. */
  cutShortForSteer(): boolean {
    const active = this.active;
    if (!active || active.interrupted) return false;
    if (active.steered) return true;
    active.steered = true;
    this.cancel();
    return true;
  }

  private cancel() {
    for (const resolve of this.pendingQuestions.values()) resolve({});
    this.pendingQuestions.clear();
    this.client?.notify("session/cancel", { sessionId: this.sessionId });
  }

  /** Close the current stretch of message text as its own commentary message.
   *  Called when a tool call starts so narration before the work folds away
   *  and only the latest stretch stays visible. No-op while silent, so
   *  providers that never report tool calls behave exactly as before. */
  private sealMessagePart(): void {
    const active = this.active;
    if (!active || !active.text.trim()) return;
    this.options.onEvent({
      type: "item.completed",
      threadId: this.options.threadId,
      turnId: active.turnId,
      atMs: Date.now(),
      item: { type: "agentMessage", id: acpTextItemId(active.items, active.part), text: active.text },
    });
    active.part += 1;
    active.text = "";
  }
  private update(params: unknown) {
    const envelope = record(params);
    if (envelope.sessionId && this.sessionId && envelope.sessionId !== this.sessionId) return;
    const update = record(envelope.update);
    if (update.sessionUpdate === "config_option_update") {
      this.setup.configOptions = update.configOptions;
      this.options.onModels(acpModels(this.options.provider, this.setup));
    }
    const active = this.active;
    if (!active) return;
    const base = { threadId: this.options.threadId, turnId: active.turnId };
    if (update.sessionUpdate === "agent_message_chunk" || update.sessionUpdate === "agent_thought_chunk") {
      const content = record(update.content);
      if (content.type !== "text" || typeof content.text !== "string") return;
      const thought = update.sessionUpdate === "agent_thought_chunk";
      const key = thought ? "reasoning" : "text";
      const itemId = thought ? `reasoning_${active.items}` : acpTextItemId(active.items, active.part);
      if (!active[key]) this.options.onEvent({ type: "item.started", ...base, atMs: Date.now(), item: thought
        ? { type: "reasoning", id: itemId, summary: [], content: [] }
        : { type: "agentMessage", id: itemId, text: "" } });
      active[key] += content.text;
      this.options.onEvent({ type: "item.delta", ...base, itemId, stream: thought ? "reasoning" : "text", delta: content.text });
    } else if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
      this.sealMessagePart();
    } else if (update.sessionUpdate === "plan") {
      this.options.onEvent({ type: "turn.plan", ...base, steps: rows(update.entries).map((entry) => ({
        step: String(entry.content ?? ""), status: entry.status === "completed" ? "completed" : entry.status === "in_progress" ? "inProgress" : "pending",
      })) });
    }
  }

  private async permission(params: unknown): Promise<unknown> {
    const request = record(params);
    const options = rows(request.options);
    const active = this.active;
    if (!active || this.options.readOnly) return { outcome: { outcome: "cancelled" } };
    // Preserve native option IDs; a label is not a protocol response.
    const requestId = `acp_${this.options.threadId}_${Date.now()}`;
    const choices = options.filter((option) => typeof option.optionId === "string");
    const question = { id: "permission", header: "Permission", question: String(record(request.toolCall).title ?? "Allow this action?"), options: choices.map((option) => ({ label: String(option.name ?? option.optionId) })) };
    const answer = new Promise<Record<string, { answers: string[] }>>((resolve) => this.pendingQuestions.set(requestId, resolve));
    this.options.onEvent({ type: "question.asked", threadId: this.options.threadId, turnId: active.turnId, requestId, item: { type: "question", id: requestId, questions: [question], isBlocking: true } });
    const selected = (await answer).permission?.answers[0];
    this.pendingQuestions.delete(requestId);
    const option = choices.find((choice) => choice.name === selected || choice.optionId === selected);
    return option ? { outcome: { outcome: "selected", optionId: option.optionId } } : { outcome: { outcome: "cancelled" } };
  }
  answer(requestId: string, answers: Record<string, { answers: string[] }>): boolean {
    const resolve = this.pendingQuestions.get(requestId);
    if (!resolve) return false;
    resolve(answers); return true;
  }
  hasPendingQuestion(): boolean { return this.pendingQuestions.size > 0; }
  async interrupt(): Promise<void> {
    const active = this.active;
    if (!active) return;
    if (!active.stop) {
      active.interrupted = true;
      let finish!: () => void;
      const done = new Promise<void>((resolve) => { finish = resolve; });
      const timer = setTimeout(() => this.stop(), 3_000);
      active.stop = { done, finish, timer };
      this.cancel();
    }
    await active.stop.done;
  }
  private finish(status: "completed" | "interrupted" | "failed", error?: string) {
    const active = this.active;
    if (!active) return;
    const base = { threadId: this.options.threadId, turnId: active.turnId };
    if (active.text) this.options.onEvent({ type: "item.completed", ...base, atMs: Date.now(), item: { type: "agentMessage", id: acpTextItemId(active.items, active.part), text: active.text } });
    if (active.reasoning) this.options.onEvent({ type: "item.completed", ...base, atMs: Date.now(), item: { type: "reasoning", id: `reasoning_${active.items}`, summary: [], content: [active.reasoning] } });
    this.active = undefined;
    if (active.stop) {
      clearTimeout(active.stop.timer);
      active.stop.finish();
    }
    this.options.onEvent({ type: "turn.completed", ...base, status, durationMs: Date.now() - active.started, ...(error && status === "failed" ? { error: { message: error } } : {}) });
  }
  stop(): void {
    this.stopped = true;
    if (this.active && !this.active.interrupted) this.cancel();
    this.client?.kill();
    this.finish("interrupted");
  }
}
