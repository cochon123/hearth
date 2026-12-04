/**
 * Codex (ChatGPT's `codex app-server`) behind the AI loop's adapter contract (`@hearth/ai-loop`).
 *
 * Moved out of `agent-host.ts`, where it was mixed into the host with the turn bookkeeping that every provider needs; that
 * part now lives in the loop's `TurnSupervisor`, and what is left here is Codex's own: its child process and sign-in, the
 * translation between its protocol and the wire (the id maps are private to this file: a Codex id never leaves it), and the
 * one-shot side conversations (a title, a picture review) that run on its client.
 */
import { providerEnv } from "./provider-env";
import type {
  AgentCommand,
  AgentEvent,
  AgentSettings,
  HearthModelInfo,
  ThreadId,
  ToolResult,
  TurnId,
  UserInputPart,
} from "@/agent/contracts";
import {
  defineCapabilities,
  type ProviderAdapter,
  type ProviderCapabilities,
  type TurnControl,
} from "@hearth/ai-loop";
import { attachedFileText, HEARTH_BASE_INSTRUCTIONS, wrapHouseContext } from "@/agent/prompt";
import { ensureLanguageTools, toDynamicToolSpecs } from "@/agent/tools/registry";
import { LANGUAGE_TOOL_NAMES, languageToolsOffered, withLanguageInstructions } from "@/agent/tools/language";
import { picturesForModel, toolResultTextForModel } from "@/agent/tools/capture";
import { CodexAppServerClient } from "./codex-client";
import { designChatCodexArgs, HEARTH_DEFAULT_EFFORT, HEARTH_DEFAULT_MODEL, resolveHostCodexBinary } from "./codex-home";
import {
  authFromLoginCompleted,
  chatgptPlanName,
  codexErrorCode,
  mapAuthMethod,
  mapModels,
  mapTurnStatus,
  parsePlanSteps,
  presentCodexError,
  rememberThread,
  rememberTurn,
  SIGN_IN_MESSAGE,
  threadItemToAgentItem,
  type IdMaps,
} from "./normalize";
import {
  TITLE_DEVELOPER_INSTRUCTIONS,
  TITLE_EFFORT,
  TITLE_MODEL,
  TITLE_OUTPUT_SCHEMA,
  TITLE_SERVICE_TIER,
  TITLE_TIMEOUT_MS,
  buildTitlePrompt,
  textFromParts,
  titleFromCollectedTexts,
} from "./thread-title";

const PACKAGE_VERSION = "0.1.0";
const DELTA_STREAMS: Partial<Record<string, Extract<AgentEvent, { type: "item.delta" }>["stream"]>> = {
  "item/agentMessage/delta": "text",
  "item/reasoning/summaryTextDelta": "reasoningSummary",
  "item/reasoning/textDelta": "reasoning",
};
/** How long a question to the person waits for an answer before the AI is told there was none. */
const QUESTION_TIMEOUT_MS = 90_000;

export interface CodexAdapterOptions {
  control: TurnControl;
  /** The Codex home this host runs it in, and the scratch folder it works in. */
  home: () => string;
  scratch: () => string;
  /** Explicit binary (tests), and where the desktop app keeps its own download. */
  binary?: string;
  userDataDir?: string;
  /** What this adapter knows changed (sign-in, models): the host tells the windows. */
  onChange: () => void;
  /** Whether a partner's reviewer is the one asked for pictures (the host decides; Codex answers `reviewModel`). */
  visualReviewTool: () => { offered: boolean; name: string };
  /** How long a stop waits for the provider to say the turn ended before it takes the provider down (default 3 s). Tests shorten it. */
  stopWaitMs?: number;
}

interface PendingQuestion {
  threadId: ThreadId;
  turnId: TurnId;
  resolve: (answers: Record<string, { answers: string[] }>) => void;
}

/** A side conversation on Codex that is not part of the person's chat: a title, a picture review. */
interface OneShotWaiter {
  texts: string[];
  finish: (outcome: OneShotOutcome) => void;
}
export interface OneShotOutcome {
  texts: string[];
  status: "completed" | "interrupted" | "failed" | "inProgress" | "timeout";
}
export interface OneShotRequest {
  model: string;
  developerInstructions: string;
  input: unknown[];
  outputSchema: unknown;
  effort: string;
  serviceTier?: string;
  /** Offered tools: the picture review offers none (an empty list); a title leaves it out. */
  dynamicTools?: unknown[];
  timeoutMs: number;
  /** What a failure to open the conversation says. */
  startError: string;
}

export class CodexAdapter implements ProviderAdapter {
  readonly id = "codex";
  private client: CodexAppServerClient | null = null;
  private readonly maps: IdMaps = {
    threadByCodex: new Map(),
    turnByCodex: new Map(),
    codexThreadByClient: new Map(),
    codexTurnByClient: new Map(),
  };
  models: HearthModelInfo[] = [];
  auth: { authenticated: boolean; authMethod: "chatgpt" | "api-key" | "none"; message?: string; plan?: string } = {
    authenticated: false,
    authMethod: "none",
  };
  installed = false;
  private restarting = false;
  private stopped = false;
  private backoffMs = 500;
  /** True only after the app-server has finished starting. A crash before that must not wipe other providers. */
  private codexLive = false;
  private readonly codexStartingTurns = new Set<TurnId>();
  /** Input awaiting its Codex turn id, so early notifications can be translated. */
  private readonly pendingClientInputs = new Map<TurnId, UserInputPart[]>();
  /** Codex turn ids that already reported completed: guards duplicate interrupts. */
  private readonly finishedCodexTurns = new Set<string>();
  private readonly pendingQuestions = new Map<string, PendingQuestion>();
  private readonly titled = new Set<ThreadId>();
  private readonly titling = new Set<ThreadId>();
  private readonly createdHere = new Set<ThreadId>();
  private readonly firstUserText = new Map<ThreadId, string>();
  private readonly oneShots = new Map<string, OneShotWaiter>();
  private readonly localUserTurns = new Set<TurnId>();

  constructor(private readonly options: CodexAdapterOptions) {}

  private get control(): TurnControl {
    return this.options.control;
  }

  capabilities(): ProviderCapabilities {
    return defineCapabilities({
      sessions: { supportsModelSwitchInSession: true },
      threads: { canResumeThread: true, canRollbackThread: true, exposesNativeThreadId: true },
      turns: {
        exposesNativeTurnId: true,
        emitsTurnStarted: true,
        emitsTurnCompleted: true,
        supportsInterrupt: true,
        supportsActiveSteering: true,
        activeSteeringAcceptsAttachments: true,
        supportsSteeringByInterruptRestart: true,
        terminalStatusQuality: "strong",
      },
      streaming: { streamsAssistantText: true, streamsReasoning: true, streamsPlanText: true, emitsMessageCompleted: true },
      tools: { exposesToolItemIds: true, emitsToolStarted: true, emitsToolCompleted: true, supportsDynamicToolCallbacks: true },
      planning: { emitsPlanUpdated: true, supportsStructuredQuestions: true },
      context: { acceptsDeveloperContext: true, acceptsSyntheticUserContext: true, canConsumeHandoffSummaries: true, supportsDeltaHandoff: true },
      identity: { nativeThreadIds: "strong", nativeTurnIds: "strong", nativeItemIds: "strong", nativeRequestIds: "strong" },
    });
  }

  // --- what the host asks of it ------------------------------------------------------------------------------------

  /** The host's own checks, before it spawns anything. */
  detectInstalled(): void {
    this.installed = Boolean(resolveHostCodexBinary({ override: this.options.binary, userDataDir: this.options.userDataDir }));
  }

  /** Rehearsal (a recorded conversation played back): there is no process, and the sign-in is taken as done. */
  seedRehearsal(models: HearthModelInfo[]): void {
    this.installed = true;
    this.auth = { authenticated: true, authMethod: "chatgpt" };
    this.models = models;
  }

  async connect(): Promise<void> {
    if (this.stopped || this.client) return;
    await this.spawnClient();
  }

  hasPendingQuestion(): boolean {
    return this.pendingQuestions.size > 0;
  }

  /** Whether a picture review can run on Codex now, and on which model. */
  reviewModel(latest: (models: HearthModelInfo[]) => string | null): string | null {
    return this.client && this.auth.authenticated ? latest(this.models) : null;
  }

  /** A person set this conversation's title: it needs none from the AI. */
  markTitled(threadId: ThreadId): void {
    this.titled.add(threadId);
  }

  stop(): void {
    this.stopped = true;
    for (const pending of this.pendingQuestions.values()) pending.resolve({});
    this.pendingQuestions.clear();
    for (const waiter of this.oneShots.values()) waiter.finish({ texts: waiter.texts, status: "failed" });
    this.client?.kill();
    this.client = null;
  }

  async handle(command: AgentCommand): Promise<boolean> {
    if (command.type === "turn.start") this.codexStartingTurns.add(command.turnId);
    switch (command.type) {
      case "thread.start":
        await this.threadStart(command.threadId, command.settings, command.developerInstructions);
        return true;
      case "thread.resume":
        await this.threadResume(command.threadId, command.providerThread.id, command.settings, command.developerInstructions);
        return true;
      case "turn.start":
        try {
          await this.turnStart(command);
          if (this.control.activeTurn(command.threadId)?.turnId === command.turnId && !this.control.hasStarted(command.turnId)) {
            this.control.emit({ type: "turn.completed", threadId: command.threadId, turnId: command.turnId, status: "failed", durationMs: 0 });
          }
        } catch (error) {
          if (this.control.isCancelled(command.turnId)) return true;
          if (this.control.activeTurn(command.threadId)?.turnId !== command.turnId) return true;
          this.control.emit({
            type: "error",
            threadId: command.threadId,
            turnId: command.turnId,
            message: error instanceof Error ? error.message : "The design partner could not start.",
            willRetry: false,
          });
          this.control.emit({ type: "turn.completed", threadId: command.threadId, turnId: command.turnId, status: "failed", durationMs: 0 });
        } finally {
          this.codexStartingTurns.delete(command.turnId);
        }
        return true;
      case "turn.steer":
        await this.turnSteer(command);
        return true;
      case "turn.interrupt":
        await this.turnInterrupt(command.threadId, command.turnId);
        return true;
      case "question.answer":
        this.pendingQuestions.get(command.requestId)?.resolve(command.answers);
        this.pendingQuestions.delete(command.requestId);
        return true;
      case "auth.login":
        await this.login(command.method);
        return true;
      case "auth.logout":
        await this.client?.request("account/logout", {});
        this.auth = { authenticated: false, authMethod: "none" };
        this.control.emit({ type: "host.auth.changed", authenticated: false, authMethod: "none" });
        return true;
      case "thread.rollback":
        await this.applyRollback(command.threadId, command.turnIds);
        return true;
      default:
        return false;
    }
  }

  /** Read the sign-in again (the host's `models.list` / `provider.refresh`). */
  async refreshAuth(refreshToken: boolean): Promise<void> {
    if (!this.client) return;
    const previous = this.auth;
    try {
      const status = (await this.client.request("getAuthStatus", {
        includeToken: false,
        refreshToken,
      })) as { authMethod?: string | null };
      const authenticated = Boolean(status.authMethod) && status.authMethod !== null;
      const authMethod = mapAuthMethod(status.authMethod);
      this.auth = {
        authenticated,
        authMethod,
        plan: authenticated && authMethod === "chatgpt" ? await this.readChatGptPlan() : undefined,
      };
    } catch {
      /* keep previous */
    }
    if (previous.authenticated !== this.auth.authenticated || previous.authMethod !== this.auth.authMethod) {
      this.control.emit({ type: "host.auth.changed", authenticated: this.auth.authenticated, authMethod: this.auth.authMethod });
    }
  }

  // --- the app-server's life ---------------------------------------------------------------------------------------

  private reconnect(): void {
    if (this.stopped || this.restarting) return;
    this.restarting = true;
    const wait = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 15_000);
    setTimeout(() => {
      this.restarting = false;
      if (!this.stopped) void this.spawnClient();
    }, wait);
  }

  async start(): Promise<void> {
    await this.spawnClient();
  }

  private async spawnClient(): Promise<void> {
    this.codexLive = false;
    const bin = resolveHostCodexBinary({ override: this.options.binary, userDataDir: this.options.userDataDir });
    this.installed = Boolean(bin);
    if (!bin) {
      this.client?.kill();
      this.client = null;
      this.auth = { authenticated: false, authMethod: "none", message: "ChatGPT isn’t on this computer." };
      this.options.onChange();
      return;
    }
    const isNodeScript = bin.endsWith(".mjs") || bin.endsWith(".js") || bin === process.execPath;
    const args = isNodeScript ? [] : [...designChatCodexArgs(this.options.home()), "app-server", "--listen", "stdio://"];
    const command = isNodeScript ? process.execPath : bin;
    const commandArgs = isNodeScript ? [bin, ...args] : args;
    try {
      this.client = CodexAppServerClient.spawn(command, commandArgs, {
        cwd: this.options.scratch(),
        env: providerEnv({ CODEX_HOME: this.options.home(), RUST_LOG: "error" }),
      });
      this.client.child.on("exit", () => {
        if (this.stopped || this.restarting || !this.codexLive) return;
        this.codexLive = false;
        for (const { threadId, turnId } of this.control.activeTurns()) {
          if (!this.codexStartingTurns.has(turnId) && !this.maps.codexTurnByClient.has(turnId)) continue;
          this.control.emit({ type: "turn.completed", threadId, turnId, status: "failed", durationMs: 0,
            error: { message: "Hearth lost the design partner. You can try again.", code: "network" } });
          this.control.clearStarting(turnId);
          this.control.clearCancelled(turnId);
        }
        this.control.emit({ type: "error", message: "Hearth lost the design partner and is reconnecting.", willRetry: true });
        this.reconnect();
      });
      this.bindClient(this.client);
      await this.initialize();
      this.backoffMs = 500;
    } catch (error) {
      this.codexLive = false;
      this.client?.kill();
      this.client = null;
      this.models = [];
      this.installed = true;
      this.auth = {
        authenticated: false,
        authMethod: "none",
        message: error instanceof Error && /could not find/i.test(error.message)
          ? "ChatGPT isn’t on this computer."
          : "ChatGPT couldn’t start on this computer.",
      };
      this.options.onChange();
      this.reconnect();
    }
  }

  private bindClient(client: CodexAppServerClient): void {
    client.onNotification("*", (raw) => {
      const envelope = raw as { method?: string; params?: unknown };
      if (envelope.method) this.onCodexNotification(envelope.method, envelope.params);
    });
    client.onServerRequest("item/tool/call", async (params) => this.onToolCall(params));
    client.onServerRequest("item/tool/requestUserInput", async (params) => this.onUserInput(params));
  }

  private async initialize(): Promise<void> {
    const client = this.client;
    if (!client) return;
    await client.request("initialize", {
      clientInfo: { name: "hearth", title: "Hearth", version: PACKAGE_VERSION },
      capabilities: { experimentalApi: true, requestAttestation: false },
    });
    try {
      const listed = await client.request("model/list", {});
      this.models = mapModels(listed);
    } catch {
      this.models = [];
    }
    await this.refreshAuth(true);
    this.codexLive = true;
    this.options.onChange();
  }

  /** The signed-in ChatGPT plan ("Plus", "Free"…), or undefined when unknown. */
  private async readChatGptPlan(): Promise<string | undefined> {
    try {
      // Plan is a label, not a gate: never hold "ready" waiting on it.
      const read = (await this.client?.request("account/read", {}, 5_000)) as
        | { account?: { type?: string; planType?: string | null } | null }
        | undefined;
      return read?.account?.type === "chatgpt" ? chatgptPlanName(read.account.planType) : undefined;
    } catch {
      return undefined;
    }
  }

  private async login(method: "chatgpt" | "chatgptDeviceCode"): Promise<void> {
    if (!this.client) return;
    const result = (await this.client.request("account/login/start", { type: method })) as Record<string, unknown>;
    this.control.emit({
      type: "host.login.pending",
      method,
      authUrl: typeof result.authUrl === "string" ? result.authUrl : undefined,
      verificationUrl: typeof result.verificationUrl === "string" ? result.verificationUrl : undefined,
      userCode: typeof result.userCode === "string" ? result.userCode : undefined,
    });
  }

  // --- conversations and turns -------------------------------------------------------------------------------------

  private async threadStart(threadId: ThreadId, settings: AgentSettings, developerInstructions: string): Promise<void> {
    this.createdHere.add(threadId);
    if (!this.client) return;
    if (languageToolsOffered()) await ensureLanguageTools();
    const review = this.options.visualReviewTool();
    const specs = toDynamicToolSpecs([
      ...(review.offered ? [] : [review.name]),
      ...(languageToolsOffered() ? [] : LANGUAGE_TOOL_NAMES),
    ]);
    const result = (await this.client.request("thread/start", {
      model: settings.model || HEARTH_DEFAULT_MODEL,
      cwd: this.options.scratch(),
      approvalPolicy: "never",
      sandbox: "read-only",
      ephemeral: false,
      baseInstructions: HEARTH_BASE_INSTRUCTIONS,
      developerInstructions: withLanguageInstructions(developerInstructions),
      dynamicTools: specs,
    })) as { thread?: { id?: string }; model?: string; reasoningEffort?: string };
    const codexThreadId = String(result.thread?.id ?? "");
    rememberThread(this.maps, threadId, codexThreadId);
    this.control.emit({
      type: "thread.started",
      threadId,
      providerThread: { provider: "codex", id: codexThreadId },
      model: result.model ?? settings.model,
      effort: result.reasoningEffort ?? settings.effort ?? HEARTH_DEFAULT_EFFORT,
    });
  }

  private async threadResume(threadId: ThreadId, codexThreadId: string, settings: AgentSettings, developerInstructions: string): Promise<void> {
    if (!this.client) return;
    rememberThread(this.maps, threadId, codexThreadId);
    try {
      await this.client.request("thread/resume", { threadId: codexThreadId });
      this.control.emit({
        type: "thread.started",
        threadId,
        providerThread: { provider: "codex", id: codexThreadId },
        model: settings.model,
        effort: settings.effort,
      });
    } catch {
      await this.threadStart(threadId, settings, developerInstructions);
    }
  }

  private async applyRollback(threadId: ThreadId, turnIds: TurnId[]): Promise<void> {
    const unique = [...new Set(turnIds.filter(Boolean))];
    if (unique.length === 0) return;
    if (this.client) {
      const codexThreadId = this.maps.codexThreadByClient.get(threadId);
      const beforeTurnId = this.maps.codexTurnByClient.get(unique[0]!);
      if (codexThreadId && beforeTurnId) {
        try {
          await this.client.request("thread/revert", { threadId: codexThreadId, beforeTurnId });
        } catch {
          try {
            await this.client.request("thread/rollback", { threadId: codexThreadId, numTurns: unique.length });
          } catch {
            /* local hide still applies */
          }
        }
      }
    }
    const atMs = Date.now();
    for (const turnId of unique) {
      this.control.emit({ type: "turn.discarded", threadId, turnId, atMs });
      const codexTurnId = this.maps.codexTurnByClient.get(turnId);
      if (codexTurnId) this.maps.turnByCodex.delete(codexTurnId);
      this.maps.codexTurnByClient.delete(turnId);
    }
  }

  private emitLocalUserMessage(threadId: ThreadId, turnId: TurnId, parts: UserInputPart[]): void {
    if (this.localUserTurns.has(turnId)) return;
    const kept = parts.filter((part) => part.type !== "text" || part.text.trim().length > 0);
    if (kept.length === 0) return;
    this.localUserTurns.add(turnId);
    this.control.emit({
      type: "item.started",
      threadId,
      turnId,
      atMs: Date.now(),
      item: { type: "userMessage", id: `user_${turnId}_${kept.length}_${Date.now()}`, parts: kept },
    });
  }

  private ensureCodexTurnStarted(threadId: ThreadId, turnId: TurnId, codexTurnId: string): void {
    if (!this.control.hasStarted(turnId)) {
      this.control.emit({
        type: "turn.started",
        threadId,
        turnId,
        providerTurn: { provider: "codex", id: codexTurnId },
        atMs: Date.now(),
      });
    }
    const parts = this.pendingClientInputs.get(turnId);
    if (parts) this.emitLocalUserMessage(threadId, turnId, parts);
  }

  private async turnStart(command: Extract<AgentCommand, { type: "turn.start" }>): Promise<void> {
    if (this.control.isCancelled(command.turnId)) {
      this.control.clearStarting(command.turnId);
      this.control.clearCancelled(command.turnId);
      return;
    }
    this.control.markStarting(command.turnId);
    try {
      await this.startTurn(command);
    } catch (error) {
      if (!this.control.isCancelled(command.turnId)) throw error;
    } finally {
      this.control.clearStarting(command.turnId);
      this.control.clearCancelled(command.turnId);
    }
  }

  private async startTurn(command: Extract<AgentCommand, { type: "turn.start" }>): Promise<void> {
    if (command.rollbackTurnIds?.length) {
      await this.applyRollback(command.threadId, command.rollbackTurnIds);
      if (this.control.isCancelled(command.turnId)) return;
    }
    this.control.setActiveTurn(command.threadId, { threadId: command.threadId, turnId: command.turnId, houseId: command.houseId });
    if (!this.firstUserText.has(command.threadId)) {
      const text = textFromParts(command.input);
      if (text) this.firstUserText.set(command.threadId, text);
    }
    if (!this.auth.authenticated) {
      this.control.emit({
        type: "error",
        threadId: command.threadId,
        turnId: command.turnId,
        message: SIGN_IN_MESSAGE,
        code: "unauthorized",
        willRetry: false,
      });
      return;
    }
    if (!this.client) return;
    let codexThreadId = this.maps.codexThreadByClient.get(command.threadId);
    if (!codexThreadId) {
      await this.threadStart(command.threadId, command.settings, "");
      if (this.control.isCancelled(command.turnId)) return;
      codexThreadId = this.maps.codexThreadByClient.get(command.threadId);
    }
    if (!codexThreadId) return;
    const input = userInputFromParts(command.houseContext, command.input, command.contextImages);
    this.pendingClientInputs.set(command.turnId, command.input);
    let result: { turn?: { id?: string } };
    try {
      result = (await this.client.request("turn/start", {
        threadId: codexThreadId,
        input,
        effort: command.settings.effort || HEARTH_DEFAULT_EFFORT,
        summary: "auto",
        model: command.settings.model || undefined,
      })) as { turn?: { id?: string } };
    } finally {
      this.pendingClientInputs.delete(command.turnId);
    }
    const codexTurnId = String(result.turn?.id ?? `turn_${Date.now()}`);
    rememberTurn(this.maps, command.turnId, codexTurnId);
    // A very fast turn can complete before the turn/start response returns.
    // The notification path already mapped and completed this Hearth turn.
    if (this.finishedCodexTurns.has(codexTurnId)) return;
    if (this.control.isCancelled(command.turnId)) {
      try {
        await this.client.request("turn/interrupt", { threadId: codexThreadId, turnId: codexTurnId });
      } catch {
        /* the provider may already have completed while Stop was requested */
      }
      return;
    }
    this.ensureCodexTurnStarted(command.threadId, command.turnId, codexTurnId);
    this.emitLocalUserMessage(command.threadId, command.turnId, command.input);
  }

  private async turnSteer(command: Extract<AgentCommand, { type: "turn.steer" }>): Promise<void> {
    const { threadId } = command;
    const clientTurnId = this.control.activeTurn(threadId)?.turnId;
    if (!clientTurnId || (command.turnId && command.turnId !== clientTurnId)) {
      this.missSteer(command);
      return;
    }
    // Steering right after sending: ChatGPT may not have named its turn yet.
    const codexTurnId = await this.codexTurnOnceStarted(threadId, clientTurnId);
    const codexThreadId = this.maps.codexThreadByClient.get(threadId);
    if (!this.client || !codexThreadId || !codexTurnId) {
      this.missSteer(command, clientTurnId);
      return;
    }
    try {
      await this.client.request("turn/steer", {
        threadId: codexThreadId,
        expectedTurnId: codexTurnId,
        input: userInputFromParts("", command.input),
      });
    } catch {
      this.missSteer(command, clientTurnId);
      return;
    }
    this.emitSteerMessage(threadId, clientTurnId, command.input);
  }

  private async codexTurnOnceStarted(threadId: ThreadId, clientTurnId: TurnId): Promise<string | undefined> {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const codexTurnId = this.maps.codexTurnByClient.get(clientTurnId);
      if (codexTurnId) return codexTurnId;
      if (this.control.activeTurn(threadId)?.turnId !== clientTurnId || Date.now() > deadline) return undefined;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** The message never reached the AI. The window that sent it sends it again once the pass ends. */
  private missSteer(command: Extract<AgentCommand, { type: "turn.steer" }>, turnId = command.turnId): void {
    this.control.emit({
      type: "error",
      threadId: command.threadId,
      ...(turnId ? { turnId } : {}),
      message: "Hearth will send this message when the current design pass ends.",
      code: "steerMissed",
      willRetry: true,
      ...(command.steerId ? { steerId: command.steerId } : {}),
    });
  }

  /** A steering message joins the running turn, after the one that started it. */
  private emitSteerMessage(threadId: ThreadId, turnId: TurnId, parts: UserInputPart[]): void {
    const kept = parts.filter((part) => part.type !== "text" || part.text.trim().length > 0);
    if (kept.length === 0) return;
    // ChatGPT repeats the message back; this turn's messages are already shown.
    this.localUserTurns.add(turnId);
    this.control.emit({
      type: "item.started",
      threadId,
      turnId,
      atMs: Date.now(),
      item: { type: "userMessage", id: `user_${turnId}_steer_${Date.now()}`, parts: kept },
    });
  }

  private async turnInterrupt(threadId: ThreadId, requestedTurnId?: TurnId): Promise<void> {
    const activeTurnId = this.control.activeTurn(threadId)?.turnId;
    if (requestedTurnId && activeTurnId && requestedTurnId !== activeTurnId) return;
    const clientTurnId = requestedTurnId ?? activeTurnId;
    const codexTurnId = clientTurnId ? this.maps.codexTurnByClient.get(clientTurnId) : undefined;
    if (clientTurnId) this.control.markCancelled(clientTurnId);
    if (clientTurnId) {
      for (const [requestId, pending] of this.pendingQuestions) {
        if (pending.threadId !== threadId || pending.turnId !== clientTurnId) continue;
        pending.resolve({});
        this.pendingQuestions.delete(requestId);
      }
    }
    const finishLocally = () => {
      if (clientTurnId) {
        this.control.emit({ type: "turn.completed", threadId, turnId: clientTurnId, status: "interrupted", durationMs: 0 });
      }
    };
    const codexThreadId = this.maps.codexThreadByClient.get(threadId);
    if (!this.client || !codexThreadId || !codexTurnId) {
      // A turn/start request may still be in flight. Tear down its provider
      // before claiming that the design pass has stopped.
      if (activeTurnId === clientTurnId && this.client) await this.resetAfterFailedInterrupt(this.client);
      finishLocally();
      if (clientTurnId && !this.control.isStarting(clientTurnId)) this.control.clearCancelled(clientTurnId);
      return;
    }
    const client = this.client;
    let providerStopped = false;
    try {
      await client.request("turn/interrupt", { threadId: codexThreadId, turnId: codexTurnId });
    } catch {
      if (!this.finishedCodexTurns.has(codexTurnId)) {
        await this.resetAfterFailedInterrupt(client);
        providerStopped = true;
      }
    }
    if (!providerStopped && !this.finishedCodexTurns.has(codexTurnId)) {
      await new Promise<void>((resolve) => {
        const started = Date.now();
        const timer = setInterval(() => {
          if (this.finishedCodexTurns.has(codexTurnId) || Date.now() - started >= (this.options.stopWaitMs ?? 3_000)) {
            clearInterval(timer);
            resolve();
          }
        }, 50);
      });
    }
    if (clientTurnId && !this.finishedCodexTurns.has(codexTurnId)) {
      if (!providerStopped) await this.resetAfterFailedInterrupt(client);
      finishLocally();
    }
    if (clientTurnId && !this.control.isStarting(clientTurnId)) this.control.clearCancelled(clientTurnId);
  }

  private async resetAfterFailedInterrupt(client: CodexAppServerClient): Promise<void> {
    if (this.client !== client) return;
    this.codexLive = false;
    const exited = new Promise<boolean>((resolve) => client.child.once("exit", () => resolve(true)));
    client.kill();
    const didExit = await Promise.race([exited, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2_500))]);
    this.client = null;
    this.reconnect();
    if (!didExit) throw new Error("The design partner has not confirmed that it stopped.");
    for (const { threadId, turnId } of this.control.activeTurns()) {
      if (!this.maps.codexTurnByClient.has(turnId) && !this.codexStartingTurns.has(turnId)) continue;
      this.control.emit({ type: "turn.completed", threadId, turnId, status: this.control.isCancelled(turnId) ? "interrupted" : "failed", durationMs: 0,
        error: this.control.isCancelled(turnId) ? undefined : { message: "Hearth lost the design partner. You can try again.", code: "network" } });
    }
  }

  // --- what Codex asks of Hearth -----------------------------------------------------------------------------------

  /** A provider request can arrive before turn/start answers; bind it to the starting turn. */
  private clientTurnForRequest(threadId: ThreadId, rawTurnId: string): TurnId | undefined {
    const starting = this.control.activeTurn(threadId)?.turnId;
    if (rawTurnId && starting && this.codexStartingTurns.has(starting) && !this.maps.turnByCodex.has(rawTurnId)) {
      rememberTurn(this.maps, starting, rawTurnId);
      this.ensureCodexTurnStarted(threadId, starting, rawTurnId);
    }
    return this.maps.turnByCodex.get(rawTurnId);
  }

  private async onToolCall(params: unknown): Promise<unknown> {
    const p = (params ?? {}) as Record<string, unknown>;
    const callId = String(p.callId ?? "");
    const namespace = p.namespace != null ? String(p.namespace) : "";
    const tool = String(p.tool ?? "");
    const threadId = this.maps.threadByCodex.get(String(p.threadId ?? ""));
    const turnId = threadId ? this.clientTurnForRequest(threadId, String(p.turnId ?? "")) : undefined;
    if (!threadId || !turnId) {
      // A request from a conversation or a turn this host did not start (or has forgotten): nothing of Codex's own ids goes out.
      return { success: false, contentItems: [{ type: "inputText", text: "This design pass is no longer available. Ask again to continue." }] };
    }
    const itemId = String(p.itemId ?? callId);
    const event: Extract<AgentEvent, { type: "tool.call" }> = {
      type: "tool.call",
      threadId,
      turnId,
      callId,
      itemId,
      tool: namespace ? `${namespace}_${tool}` : tool,
      args: p.arguments,
    };
    const result: ToolResult = await this.control.requestTool(event);
    return {
      success: result.ok,
      // Pictures the AI took to look at come back to it as images, after the text that names them.
      contentItems: [
        { type: "inputText", text: toolResultTextForModel(result) },
        ...picturesForModel(result).map((imageUrl) => ({ type: "inputImage", imageUrl })),
      ],
    };
  }

  private async onUserInput(params: unknown): Promise<unknown> {
    const p = (params ?? {}) as Record<string, unknown>;
    const requestId = String(p.itemId ?? p.requestId ?? `q_${Date.now()}`);
    const threadId = this.maps.threadByCodex.get(String(p.threadId ?? ""));
    const turnId = threadId ? this.clientTurnForRequest(threadId, String(p.turnId ?? "")) : undefined;
    if (!threadId || !turnId) return { answers: {} };
    const questions = Array.isArray(p.questions)
      ? p.questions.map((q) => {
          const row = q as Record<string, unknown>;
          return {
            id: String(row.id ?? ""),
            header: String(row.header ?? row.question ?? ""),
            question: String(row.question ?? ""),
            options: Array.isArray(row.options)
              ? row.options.map((o) => {
                  const opt = o as Record<string, unknown>;
                  return { label: String(opt.label ?? ""), description: opt.description ? String(opt.description) : undefined };
                })
              : undefined,
          };
        })
      : [];
    const item = { type: "question" as const, id: requestId, questions, isBlocking: Boolean(p.isBlocking) };
    this.control.emit({ type: "question.asked", threadId, turnId, requestId, item });
    const answers = await new Promise<Record<string, { answers: string[] }>>((resolve) => {
      const timer = setTimeout(() => resolve({}), QUESTION_TIMEOUT_MS);
      this.pendingQuestions.set(requestId, {
        threadId,
        turnId,
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
      });
    });
    return { answers };
  }

  // --- what Codex says ---------------------------------------------------------------------------------------------

  private onCodexNotification(method: string, params: unknown): void {
    const p = (params ?? {}) as Record<string, unknown>;
    const rawThreadId = String(p.threadId ?? "");
    if (rawThreadId && this.noteOneShot(rawThreadId, method, p)) return;
    // A conversation this host did not start, or has forgotten (a title or a picture review that finished late, a conversation of another run), is not
    // the window's to hear about: its ids are Codex's own and never go out.
    const threadId = this.maps.threadByCodex.get(rawThreadId);
    if (rawThreadId && !threadId) return;
    const rawCodexTurnId = String(p.turnId ?? (p.turn as { id?: string } | undefined)?.id ?? "");
    const pendingClientTurn =
      threadId && this.control.activeTurn(threadId) && this.control.isStarting(this.control.activeTurn(threadId)!.turnId)
        ? this.control.activeTurn(threadId)!.turnId
        : undefined;
    const mappedClientTurn = this.maps.turnByCodex.get(rawCodexTurnId);
    const belongsToPendingTurn = Boolean(pendingClientTurn) && (!mappedClientTurn || mappedClientTurn === pendingClientTurn);
    if (rawCodexTurnId && pendingClientTurn && !mappedClientTurn) {
      rememberTurn(this.maps, pendingClientTurn, rawCodexTurnId);
    }
    if (threadId && rawCodexTurnId && pendingClientTurn && belongsToPendingTurn) {
      this.ensureCodexTurnStarted(threadId, pendingClientTurn, rawCodexTurnId);
    }
    const turnId = this.maps.turnByCodex.get(rawCodexTurnId) ?? pendingClientTurn;
    if (method === "item/started" || method === "item/completed") {
      const itemRaw = (p.item ?? {}) as Record<string, unknown>;
      const item = threadItemToAgentItem(itemRaw, Date.now());
      if (!threadId || !turnId) return;
      if (item.type === "userMessage" && this.localUserTurns.has(turnId)) return;
      this.control.emit({ type: method === "item/started" ? "item.started" : "item.completed", threadId, turnId, item, atMs: Date.now() });
      if (method === "item/completed" && item.type === "plan") {
        this.control.emit({ type: "turn.plan", threadId, turnId, steps: parsePlanSteps(item.text) });
      }
      return;
    }
    const deltaStream = DELTA_STREAMS[method];
    if (deltaStream && threadId && turnId) {
      this.control.emit({ type: "item.delta", threadId, turnId, itemId: String(p.itemId ?? ""), stream: deltaStream, delta: String(p.delta ?? "") });
      return;
    }
    if ((method === "item/plan/delta" || method === "turn/plan/updated") && threadId && turnId) {
      const text = String(p.delta ?? p.text ?? "");
      this.control.emit({ type: "item.delta", threadId, turnId, itemId: String(p.itemId ?? "plan"), stream: "plan", delta: text });
      if (typeof p.text === "string") {
        this.control.emit({ type: "turn.plan", threadId, turnId, steps: parsePlanSteps(p.text) });
      }
      return;
    }
    if (method === "turn/started" && threadId) {
      const codexTurnId = String((p.turn as { id?: string } | undefined)?.id ?? p.turnId ?? "");
      const clientTurn = this.maps.turnByCodex.get(codexTurnId) ?? pendingClientTurn;
      if (codexTurnId && clientTurn) {
        rememberTurn(this.maps, clientTurn, codexTurnId);
        this.ensureCodexTurnStarted(threadId, clientTurn, codexTurnId);
      }
      return;
    }
    if (method === "turn/completed" && threadId) {
      const turn = (p.turn ?? {}) as Record<string, unknown>;
      const completedCodexId = String(turn.id ?? p.turnId ?? "");
      if (completedCodexId) addBounded(this.finishedCodexTurns, completedCodexId);
      const clientTurn = this.maps.turnByCodex.get(completedCodexId) ?? pendingClientTurn;
      if (!clientTurn) return;
      if (completedCodexId) rememberTurn(this.maps, clientTurn, completedCodexId);
      this.ensureCodexTurnStarted(threadId, clientTurn, completedCodexId);
      const rawError = turn.error && typeof turn.error === "object" ? turn.error : null;
      const errorCode = rawError ? codexErrorCode(rawError) : undefined;
      const rawMessage = rawError ? String((rawError as { message?: string }).message ?? "Turn failed") : undefined;
      const errorMessage = rawMessage ? presentCodexError(rawMessage, errorCode) : undefined;
      const status = mapTurnStatus(turn.status);
      this.control.emit({
        type: "turn.completed",
        threadId,
        turnId: clientTurn,
        status,
        durationMs: Number(turn.durationMs ?? 0),
        error: errorMessage ? { message: errorMessage, code: errorCode } : undefined,
      });
      if (this.createdHere.has(threadId) && !this.titled.has(threadId) && !this.titling.has(threadId) && status === "completed") {
        this.titling.add(threadId);
        void this.titleThread(threadId).finally(() => this.titling.delete(threadId));
      }
      return;
    }
    if (method === "thread/tokenUsage/updated" && threadId && turnId) {
      // Codex sends { tokenUsage: { total, last, modelContextWindow } }: `last`
      // is the newest model call (how full the context is), `total` the thread.
      const tokenUsage = (p.tokenUsage ?? p.usage ?? p) as Record<string, unknown>;
      const last = (tokenUsage.last ?? tokenUsage) as Record<string, unknown>;
      const total = (tokenUsage.total ?? tokenUsage) as Record<string, unknown>;
      const window = tokenUsage.modelContextWindow ?? tokenUsage.contextWindow;
      this.control.emit({
        type: "usage",
        threadId,
        turnId,
        input: Number(last.inputTokens ?? last.input ?? 0),
        output: Number(last.outputTokens ?? last.output ?? 0),
        total: Number(total.totalTokens ?? total.total ?? 0),
        contextWindow: window ? Number(window) : undefined,
      });
      return;
    }
    if (method === "error") {
      const err = (p.error ?? p) as Record<string, unknown>;
      const code = codexErrorCode(err) ?? (typeof err.code === "string" ? err.code : "");
      const rawMessage = String(err.message ?? "Something went wrong");
      const message = presentCodexError(rawMessage, code);
      if (p.willRetry) return;
      this.control.emit({ type: "error", threadId, turnId, message, code, willRetry: false });
      return;
    }
    if (method === "account/login/completed") {
      this.auth = authFromLoginCompleted(p);
      this.control.emit({ type: "host.auth.changed", authenticated: this.auth.authenticated, authMethod: this.auth.authMethod });
      if (!this.auth.authenticated) {
        this.control.emit({
          type: "error",
          message: presentCodexError(String(p.error ?? SIGN_IN_MESSAGE), "unauthorized"),
          code: "unauthorized",
          willRetry: false,
        });
        return;
      }
      const client = this.client;
      if (!client) return;
      void Promise.all([client.request("model/list", {}), this.readChatGptPlan()]).then(([listed, plan]) => {
        this.models = mapModels(listed);
        if (this.auth.authenticated) this.auth = { ...this.auth, plan };
        this.options.onChange();
      });
    }
  }

  // --- side conversations ------------------------------------------------------------------------------------------

  private noteOneShot(rawThreadId: string, method: string, params: Record<string, unknown>): boolean {
    const waiter = this.oneShots.get(rawThreadId);
    if (!waiter) return false;
    if (method === "item/completed") {
      const item = (params.item ?? {}) as Record<string, unknown>;
      if (String(item.type ?? "") === "agentMessage" && typeof item.text === "string") waiter.texts.push(item.text);
    } else if (method === "turn/completed") {
      const turn = (params.turn ?? {}) as Record<string, unknown>;
      waiter.finish({ texts: waiter.texts, status: mapTurnStatus(turn.status) });
    }
    return true;
  }

  /**
   * Run one question on a conversation of its own that the person never sees (it is not saved and offers no house tools),
   * and return what the AI said. Throws, in the words of `startError`, when the conversation cannot be opened.
   */
  async runOneShot(request: OneShotRequest): Promise<OneShotOutcome> {
    const client = this.client;
    if (!client) throw new Error(request.startError);
    let rawThread: string | undefined;
    try {
      const result = (await client.request("thread/start", {
        model: request.model,
        cwd: this.options.scratch(),
        approvalPolicy: "never",
        sandbox: "read-only",
        ephemeral: true,
        developerInstructions: request.developerInstructions,
        ...(request.dynamicTools ? { dynamicTools: request.dynamicTools } : {}),
        outputSchema: request.outputSchema,
      })) as { thread?: { id?: string } };
      rawThread = result.thread?.id;
      if (!rawThread) throw new Error(request.startError);
      const thread = rawThread;
      const pending = new Promise<OneShotOutcome>((resolve) => {
        const timer = setTimeout(() => {
          const waiter = this.oneShots.get(thread);
          this.oneShots.delete(thread);
          resolve({ texts: waiter?.texts ?? [], status: "timeout" });
        }, request.timeoutMs);
        this.oneShots.set(thread, {
          texts: [],
          finish: (outcome) => {
            clearTimeout(timer);
            this.oneShots.delete(thread);
            resolve(outcome);
          },
        });
      });
      await client.request("turn/start", {
        threadId: thread,
        model: request.model,
        effort: request.effort,
        ...(request.serviceTier ? { serviceTier: request.serviceTier } : {}),
        summary: "none",
        input: request.input,
        outputSchema: request.outputSchema,
      }, request.timeoutMs);
      return await pending;
    } catch (error) {
      if (rawThread) this.oneShots.get(rawThread)?.finish({ texts: this.oneShots.get(rawThread)?.texts ?? [], status: "failed" });
      throw error;
    }
  }

  private async titleThread(threadId: ThreadId): Promise<void> {
    if (!this.client || this.titled.has(threadId)) return;
    const message = this.firstUserText.get(threadId)?.trim();
    if (!message) return;
    try {
      const outcome = await this.runOneShot({
        model: TITLE_MODEL,
        developerInstructions: TITLE_DEVELOPER_INSTRUCTIONS,
        input: [{ type: "text", text: buildTitlePrompt(message), text_elements: [] }],
        outputSchema: TITLE_OUTPUT_SCHEMA,
        effort: TITLE_EFFORT,
        serviceTier: TITLE_SERVICE_TIER,
        timeoutMs: TITLE_TIMEOUT_MS,
        startError: "The title could not be written.",
      });
      // What was said by the time it ran out still makes a title; a failed or stopped one makes none.
      const title = outcome.status === "completed" || outcome.status === "timeout" ? titleFromCollectedTexts(outcome.texts) : null;
      if (!title || this.titled.has(threadId)) return;
      this.titled.add(threadId);
      this.control.emit({ type: "thread.title", threadId, title });
    } catch {
      /* a title is a nicety: the conversation goes on without one */
    }
  }
}

export function userInputFromParts(
  houseContext: string,
  parts: UserInputPart[],
  contextImages: Extract<UserInputPart, { type: "image" }>[] = [],
): unknown[] {
  const input: unknown[] = [];
  const context = wrapHouseContext(houseContext);
  if (context) {
    input.push({ type: "text", text: context, text_elements: [] });
  }
  for (const part of parts) {
    if (part.type === "text") input.push({ type: "text", text: part.text, text_elements: [] });
    else if (part.type === "image") input.push({ type: "image", url: part.dataUrl });
    else if (part.type === "file") input.push({ type: "text", text: attachedFileText(part), text_elements: [] });
    else input.push({ type: "text", text: `@${part.label} (${part.ids.join(",")})`, text_elements: [] });
  }
  for (const part of contextImages) input.push({ type: "image", url: part.dataUrl });
  return input;
}

function addBounded<T>(set: Set<T>, value: T, limit = 512): void {
  set.add(value);
  if (set.size > limit) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
}
