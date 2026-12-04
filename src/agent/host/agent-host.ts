import { ProviderController } from "./provider-controller";
import fs from "node:fs";
import path from "node:path";
import {
  defineCapabilities,
  Journal,
  TurnSupervisor,
  type HouseToolRunner,
  type JournalCursor,
  type ProviderAdapter,
  type ProviderCapabilities,
  type TurnControl,
} from "@hearth/ai-loop";
import type { AgentCommand, AgentEvent, ThreadId, ToolResult, TurnId } from "@/agent/contracts";
import { impliedPartner, mergeStudioCatalogs, PROVIDER_LABELS, resolvePreferredStudioProvider, resolveStudioModel, STUDIO_PROVIDER_IDS } from "@/agent/providers";
import { CodexAdapter, type OneShotOutcome } from "./codex-adapter";
import { FileJournalStore } from "./journal-files";
import { ToolGrants, type ToolGrant } from "./tool-grants";
import { AcpAdapter } from "./acp-adapter";
import { ClaudeAdapter } from "./claude-adapter";
import { buildTitlePrompt, parseGeneratedTitle, TITLE_DEVELOPER_INSTRUCTIONS, TITLE_OUTPUT_SCHEMA, TITLE_TIMEOUT_MS } from "./thread-title";
import {
  ensureCodexHome,
  HEARTH_DEFAULT_MODEL,
  isolatedHearthCodexHome,
  recordingsDir,
  readAccountPolicy,
  resolveHearthCodexHome,
} from "./codex-home";
import { resolvePartnerBinary } from "./studio-providers";
import { runClaudeOneShot, runClaudeVisualReview } from "./claude-review";
import { reviewParts, runAcpOneShot } from "./acp-one-shot";
import { isAcpProvider } from "./acp-adapter";
import type { AcpProvider } from "./acp-design-adapter";
import { PracticeAdapter } from "@/agent/rehearsal/practice-adapter";
import { playRehearsal } from "@/agent/rehearsal/parse";
import { loadRehearsalFile } from "@/agent/rehearsal/player";
import {
  latestVisualReviewModel,
  parseVisualReview,
  VISUAL_REVIEW_INSTRUCTIONS,
  VISUAL_REVIEW_OUTPUT_SCHEMA,
  VISUAL_REVIEW_TIMEOUT_MS,
  VISUAL_REVIEW_TOOL,
} from "./visual-review";

export { userInputFromParts } from "./codex-adapter";

const PACKAGE_VERSION = "0.1.0";
/** How long a conversation's journal is kept when nothing is written to it. */
export const JOURNAL_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

interface AgentHostOptions {
  codexBin?: string;
  /** Explicit home wins over env and policy (tests). */
  codexHome?: string;
  userDataDir?: string;
  rehearsalFile?: string;
  record?: boolean;
  onEvent?: (event: AgentEvent) => void;
  /** Loopback MCP for Claude/Cursor house tools. */
  mcp?: { port: () => number };
  /** How long a stop waits for the provider to say the turn ended before it takes the provider down (default 3 s). Tests shorten it. */
  stopWaitMs?: number;
  /** Where every turn event is recorded, in order. Default: in memory for the life of the host, or on disk in `journalDir` when that is given. */
  journal?: Journal;
  /** A folder to keep the journal in, a file per conversation, so a conversation survives the app closing (the desktop app and the daemon give one). */
  journalDir?: string;
  /** The house service, when this host and the houses are in one process (the desktop app, the daemon): the tools of a turn it holds are run there, and it is told when the turn ends. */
  houseTools?: HouseToolRunner;
}

/**
 * The AI host: the one place the studio's windows talk to the AI. The loop (`@hearth/ai-loop`'s `TurnSupervisor`) admits, stops
 * and orders turns and records them in the journal; the providers are adapters it asks in order (a recorded conversation played
 * back, Claude, the ACP agents, Codex). What is left here is what the host alone knows: what each
 * provider offers the person (`host.ready`), the picture review, and the commands that are the host's own.
 */
export class HearthAgentHost {
  private readonly loop: TurnSupervisor;
  /** What the design partners' programs are given to reach the house tools (`tool-grants.ts`). */
  private readonly grants = new ToolGrants();
  private readonly codex: CodexAdapter;
  private scratch = "";
  private home = "";
  private stopped = false;
  private partnersChecked: Promise<void> = Promise.resolve();
  private readyAnnounced = false;
  private readonly replayAborts = new Map<ThreadId, { turnId: TurnId; controller: AbortController }>();

  /** What the host knows of the design partners that is not a conversation: which are installed and signed in, and which models each offers. */
  private readonly providers = new ProviderController({
    scratch: () => this.scratch,
    onEvent: (event) => this.loop.emit(event),
    // Partner checks can answer before ChatGPT does; a snapshot then would read as signed out.
    onCatalogChange: () => { if (this.readyAnnounced) this.emitReady(); },
  });

  /** Grok Build, the older Cursor, OpenCode and Antigravity: the person's own programs, over ACP, on the loop's contract. */
  private readonly acp: AcpAdapter = new AcpAdapter({
    select: (settings) => this.providers.select(settings),
    defaultModel: (provider) => this.providers.defaultModel(provider),
    signedIn: (provider) => this.providers.signedIn(provider),
    models: (provider, models) => this.providers.acceptModels(provider, models),
    authUrl: (authUrl) => this.loop.emit({ type: "host.login.pending", method: "chatgpt", authUrl }),
    grant: (threadId) => this.grantTools(threadId),
    scratch: () => this.scratch,
    // what a session was given to reach the house tools ends with the session
    sessionEnded: (threadId) => this.grants.endThread(threadId),
    title: async (provider, message) => {
      if (!this.providers.partnerReady(provider)) return null;
      const answer = await runAcpOneShot({
        provider, scratch: path.join(this.scratch, provider, "titles"), systemPrompt: TITLE_DEVELOPER_INSTRUCTIONS, schema: TITLE_OUTPUT_SCHEMA,
        content: [{ type: "text", text: buildTitlePrompt(message) }], timeoutMs: TITLE_TIMEOUT_MS,
        words: { start: "The title could not be written.", late: "The title took too long.", unfinished: "The title was not finished." },
      });
      return parseGeneratedTitle(answer);
    },
  });

  /** Claude: the person's own program, on the loop's contract. */
  private readonly claude: ClaudeAdapter = new ClaudeAdapter({
        select: (settings) => this.providers.selectClaude(settings),
        defaultModel: () => this.providers.defaultModel("claude"),
        signedIn: () => this.providers.signedIn("claude"),
        grant: (threadId, turnId) => this.grantTools(threadId, turnId),
        scratch: () => this.scratch,
        title: async (message) => {
          const bin = this.providers.partnerReady("claude") ? resolvePartnerBinary("claude") : undefined;
          if (!bin) return null;
          const answer = await runClaudeOneShot({
            bin, cwd: path.join(this.scratch, "claude", "titles"), systemPrompt: TITLE_DEVELOPER_INSTRUCTIONS, schema: TITLE_OUTPUT_SCHEMA,
            content: [{ type: "text", text: buildTitlePrompt(message) }], timeoutMs: TITLE_TIMEOUT_MS,
            words: { start: "The title could not be written.", late: "The title took too long.", unfinished: "The title was not finished." },
          });
          return parseGeneratedTitle(answer);
        },
  });

  constructor(private readonly opts: AgentHostOptions = {}) {
    this.loop = new TurnSupervisor({
      journal: opts.journal ?? new Journal({ store: opts.journalDir ? new FileJournalStore(opts.journalDir) : undefined }),
      // `this.onEvent` is read at each event: a caller that wraps it (the WebSocket server, the CLI) sees every event.
      onEvent: (event) => {
        // a turn that is over ends the grants made for it, before anyone hears it ended: a program that kept its grant gets nothing with it
        if (event.type === "turn.completed") this.grants.endTurn(event.turnId);
        this.onEvent(event);
      },
      houseTools: opts.houseTools,
    });
    this.codex = new CodexAdapter({
      control: this.loop,
      home: () => this.home,
      scratch: () => this.scratch,
      binary: opts.codexBin,
      userDataDir: opts.userDataDir,
      stopWaitMs: opts.stopWaitMs,
      onChange: () => this.emitReady(),
      visualReviewTool: () => ({ offered: this.visualReviewAvailable(), name: VISUAL_REVIEW_TOOL }),
    });
    this.loop.adapters.push(
      new RehearsalAdapter(() => this.rehearsalFile(), this.replayAborts),
      new PracticeAdapter(),
      this.claude,
      this.acp,
      new PartnerSetupCommands(this.providers),
      new PartnerModelGuard((model) => this.belongsToPartner(model), (model) => this.partnerLabel(model)),
      this.codex,
      new HostCommands({
        refresh: async (provider) => {
          // An explicit refresh looks again: a partner installed or signed in since Hearth started must not stay "not seen".
          if (provider) await this.providers.detect();
          await this.codex.refreshAuth(false);
          this.emitReady();
        },
        review: (command) => void this.runVisualReview(command),
        setTitle: (threadId, title) => {
          this.loop.emit({ type: "thread.title", threadId, title });
          this.codex.markTitled(threadId);
          this.claude.markTitled(threadId);
          this.acp.markTitled(threadId);
        },
      }),
    );
  }

  /**
   * Where every event leaves the host. Callers wrap this (the WebSocket server broadcasts, the CLI answers tool calls), so
   * everything the host says goes through it; to say something, use the loop (`this.loop.emit`), which ends here.
   */
  onEvent(event: AgentEvent): void {
    if (event.type === "turn.completed") {
      const replay = this.replayAborts.get(event.threadId);
      if (replay?.turnId === event.turnId) this.replayAborts.delete(event.threadId);
    }
    this.opts.onEvent?.(event);
    this.record(event);
  }

  /**
   * What the host recorded of a conversation after a place (0 for all of it), oldest first, a page at a time. A place is a number and
   * the epoch of the journal it belongs to; one from another epoch (the conversation was forgotten) reads from the start, and says so.
   */
  readJournal(threadId: ThreadId, cursor: JournalCursor | number = 0, limit?: number) {
    return this.loop.readJournal(threadId, cursor, limit);
  }

  /** The house tool calls waiting for the window's answer. A window that reconnects is shown these again. */
  hasActiveTurn(): boolean {
    return this.loop.hasActiveTurn();
  }

  hasPendingQuestion(): boolean {
    return this.codex.hasPendingQuestion() || this.acp.hasPendingQuestion();
  }

  /** Resolves once the sign-in checks started with the host have answered. */
  whenPartnersChecked(): Promise<void> {
    return this.partnersChecked;
  }

  /** Start ChatGPT once the desktop app has downloaded it after boot. */
  async connectCodex(): Promise<void> {
    if (this.stopped) return;
    await this.codex.connect();
  }

  interruptActiveTurn(): Promise<boolean> {
    return this.loop.interruptActiveTurns();
  }

  interruptTurn(threadId: ThreadId, turnId: TurnId): Promise<boolean> {
    return this.loop.interruptTurn(threadId, turnId);
  }

  private rehearsalFile(): string | undefined {
    return this.opts.rehearsalFile ?? process.env.HEARTH_AGENT_REHEARSAL;
  }

  async start(): Promise<void> {
    this.home = resolveHearthCodexHome(
      this.opts.codexHome,
      this.opts.userDataDir ? isolatedHearthCodexHome(this.opts.userDataDir) : undefined,
    );
    this.scratch = ensureCodexHome(this.home).scratch;
    if (this.rehearsalFile()) {
      this.codex.seedRehearsal([
        {
          id: HEARTH_DEFAULT_MODEL,
          displayName: "Luna",
          description: "Rehearsal",
          efforts: ["low", "medium", "high"],
          defaultEffort: "medium",
          supportsImages: true,
          isDefault: true,
          hidden: false,
        },
      ]);
      this.loop.emit({
        type: "host.ready",
        account: { installed: true, authenticated: true, authMethod: "chatgpt" },
        models: this.codex.models,
        activeTurn: null,
        version: PACKAGE_VERSION,
      });
      return;
    }
    // Journals of conversations nothing has touched for a month are old: they go (a person's deleted conversation the host was never told of).
    void this.loop.journal.sweepOld(JOURNAL_MAX_AGE_MS);
    this.chooseRuntime();
    await this.codex.start();
  }

  private chooseRuntime(): void {
    // Codex is the resident app-server; other providers have isolated native sessions.
    // Know whether ChatGPT is on disk before any provider refresh publishes a snapshot.
    // Otherwise a signed-in Claude looks like the only choice and the saved model is rewritten.
    this.codex.detectInstalled();
    this.providers.detectInstalled();
    // Sign-in checks can take seconds (much longer on a cold Windows start);
    // the snapshot is published again when they answer.
    this.partnersChecked = this.providers.detect().then(() => {
      if (!this.stopped) this.providers.refreshInstalled();
    });
  }

  async stop(): Promise<void> {
    this.forceStop();
  }

  /** Synchronous last-resort teardown for bounded eval shutdown paths. */
  forceStop(): void {
    this.stopped = true;
    try { for (const replay of this.replayAborts.values()) replay.controller.abort(); this.replayAborts.clear(); } catch { /* continue tearing down */ }
    // Every adapter stops (the partners, then ChatGPT's app-server), and every house tool still waiting is answered.
    this.loop.stop();
    this.grants.stop();
  }

  async handle(command: AgentCommand): Promise<void> {
    // a conversation the person deleted: its session ends, and what it was given to reach the house tools with it
    if (command.type === "journal.forget") {
      this.acp.forget(command.threadId);
      this.claude.forget(command.threadId);
    }
    await this.loop.handle(command);
  }

  private belongsToPartner(model: string): boolean {
    if (impliedPartner(model)) return true;
    return resolveStudioModel(model, mergeStudioCatalogs(this.codex.models, this.providers.models())).provider !== "codex";
  }

  private partnerLabel(model: string): string {
    const resolved = resolveStudioModel(model, mergeStudioCatalogs(this.codex.models, this.providers.models()));
    return PROVIDER_LABELS[impliedPartner(model) ?? resolved.provider];
  }

  private emitReady(): void {
    this.readyAnnounced = true;
    const { auth, installed } = this.codex;
    const providerStatuses = this.providers.snapshot({
      id: "codex",
      label: "Codex",
      installed,
      authenticated: auth.authenticated,
      status: !installed ? "unavailable" : auth.authenticated ? "ready" : "setup",
      message: auth.message,
    });
    const defaultProvider = resolvePreferredStudioProvider(providerStatuses, readAccountPolicy().provider ?? "auto");
    const heard = providerStatuses.find((provider) => provider.id === defaultProvider);
    const active = this.loop.activeTurns();
    this.loop.emit({
      type: "host.ready",
      account: {
        installed,
        authenticated: auth.authenticated,
        authMethod: auth.authMethod,
        plan: auth.plan,
        message: heard?.id === "codex" ? auth.message : heard?.message,
        partner: heard?.id ?? "codex",
        partnerLabel: heard?.label ?? "Codex",
      },
      models: mergeStudioCatalogs(this.codex.models, this.providers.models()),
      providers: providerStatuses,
      defaultProvider,
      activeTurn: active[0] ?? null,
      activeTurns: active,
      version: PACKAGE_VERSION,
    });
  }

  /**
   * What a design partner's program is given to reach the house tools: where they are, and a grant for this conversation (and this turn, where the program is started for one). Never the daemon's token.
   * The grant's house is the one the running turn was stamped with.
   */
  grantTools(threadId?: string, turnId?: string): { url: string; token: string } | undefined {
    const port = this.opts.mcp?.port();
    // (a grant is for a conversation: a program that has none, such as one that only reads a catalog, is given nothing)
    if (!port || !threadId) return undefined;
    const active = this.loop.activeTurn(threadId);
    const token = this.grants.issue({ threadId, turnId: turnId ?? null, houseId: active && (!turnId || active.turnId === turnId) ? active.houseId ?? null : null });
    return { url: `http://127.0.0.1:${port}/mcp`, token };
  }

  /** What a token from a program is a grant for, or null: the route that takes the program's calls asks this before it does anything. */
  authorizeTools(token: string | undefined | null): ToolGrant | null {
    return this.grants.resolve(token);
  }

  /**
   * Run one of the house tools for a program that holds a grant. The call is of the grant's conversation, and of its turn where the grant has one: where the conversation has no turn running, or a turn
   * the grant is not for, or one on another house than the grant's, it is refused, in words. (A program that is given its tool configuration once, for a session that lasts across turns, holds the conversation's
   * grant: it works only while a turn is running on that conversation, and for the first house it is used on.)
   */
  async invokeHouseTool(name: string, args: unknown, grant: ToolGrant): Promise<ToolResult> {
    const callId = `mcp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const active = this.loop.activeTurn(grant.threadId);
    const refused = !active
      || (grant.turnId !== null && grant.turnId !== active.turnId)
      // (a grant that has no house yet is bound to the running turn's, once; one that has is for that house and no other)
      || (active.houseId !== undefined ? !grant.bindHouse(active.houseId) : grant.houseId !== null);
    if (refused) return { ok: false, text: "This design pass is no longer available. Ask again to continue." };
    const { threadId, turnId } = active;
    return this.loop.requestTool({ type: "tool.call", threadId, turnId, callId, itemId: callId, tool: name, args });
  }

  /** Codex when it can see pictures, otherwise a signed-in Claude, otherwise the first of the ACP agents that is signed in. The designer never picks its own critic. */
  private visualReviewer(): { kind: "codex"; model: string } | { kind: "claude"; bin: string } | { kind: "acp"; provider: AcpProvider } | null {
    const model = this.codex.reviewModel(latestVisualReviewModel);
    if (model) return { kind: "codex", model };
    const bin = this.providers.partnerReady("claude") ? resolvePartnerBinary("claude") : undefined;
    if (bin) return { kind: "claude", bin };
    const provider = STUDIO_PROVIDER_IDS.find((id): id is AcpProvider => isAcpProvider(id) && this.providers.partnerReady(id));
    return provider ? { kind: "acp", provider } : null;
  }

  visualReviewAvailable(): boolean {
    return this.visualReviewer() !== null;
  }

  private async reviewWithCodex(model: string, images: string[]): Promise<string> {
    const outcome: OneShotOutcome = await this.codex.runOneShot({
      model,
      developerInstructions: VISUAL_REVIEW_INSTRUCTIONS,
      dynamicTools: [],
      input: images.flatMap((url, index) => [
        { type: "text", text: `Image ${index + 1}`, text_elements: [] },
        { type: "image", url },
      ]),
      outputSchema: VISUAL_REVIEW_OUTPUT_SCHEMA,
      effort: "high",
      timeoutMs: VISUAL_REVIEW_TIMEOUT_MS,
      startError: "The independent review could not start.",
    });
    const answer = outcome.status === "completed" ? outcome.texts.at(-1) ?? null : null;
    if (!answer) throw new Error("The independent review did not finish.");
    return answer;
  }

  private async runVisualReview(command: Extract<AgentCommand, { type: "visual.review" }>): Promise<void> {
    try {
      if (command.images.length === 0 || command.images.some((image) => !image.startsWith("data:image/"))) {
        throw new Error("The plan pictures could not be prepared for review.");
      }
      const reviewer = this.visualReviewer();
      if (!reviewer) throw new Error("No independent reviewer is available right now.");
      const answer = reviewer.kind === "codex"
        ? await this.reviewWithCodex(reviewer.model, command.images)
        : reviewer.kind === "acp"
          ? await runAcpOneShot({
            provider: reviewer.provider,
            scratch: path.join(this.scratch, reviewer.provider, "independent-review"),
            systemPrompt: VISUAL_REVIEW_INSTRUCTIONS,
            schema: VISUAL_REVIEW_OUTPUT_SCHEMA,
            content: reviewParts(command.images),
            timeoutMs: VISUAL_REVIEW_TIMEOUT_MS,
          })
          : await runClaudeVisualReview({
            bin: reviewer.bin,
            cwd: path.join(this.scratch, "independent-review"),
            images: command.images,
            timeoutMs: VISUAL_REVIEW_TIMEOUT_MS,
          });
      this.loop.emit({
        type: "visual.review.completed",
        requestId: command.requestId,
        problems: parseVisualReview(answer, command.images.length),
      });
    } catch (error) {
      this.loop.emit({
        type: "visual.review.completed",
        requestId: command.requestId,
        problems: [],
        error: error instanceof Error ? error.message : "The independent review did not finish.",
      });
    }
  }

  private record(event: AgentEvent): void {
    const enabled = this.opts.record || process.env.HEARTH_AGENT_RECORD === "1";
    if (!enabled) return;
    const threadId =
      "threadId" in event && typeof event.threadId === "string" ? event.threadId : "host";
    try {
      const dir = recordingsDir();
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(
        path.join(dir, `${threadId}.jsonl`),
        `${JSON.stringify({ atMs: Date.now(), event })}\n`,
      );
    } catch {
      /* ignore */
    }
  }
}

// --- the adapters that sit in front of Codex ------------------------------------------------------------------------

/** A recorded conversation played back, when one is set: no process, no sign-in, no model. */
class RehearsalAdapter implements ProviderAdapter {
  readonly id = "rehearsal";
  constructor(
    private readonly file: () => string | undefined,
    private readonly replays: Map<ThreadId, { turnId: TurnId; controller: AbortController }>,
  ) {}

  capabilities(): ProviderCapabilities {
    return defineCapabilities({ turns: { emitsTurnStarted: true, emitsTurnCompleted: true, supportsInterrupt: true, terminalStatusQuality: "strong" } });
  }

  stop(): void {
    for (const replay of this.replays.values()) replay.controller.abort();
    this.replays.clear();
  }

  async handle(command: AgentCommand, control: TurnControl): Promise<boolean> {
    const file = this.file();
    if (!file) return false;
    switch (command.type) {
      case "thread.start":
      case "thread.resume":
        return true;
      case "thread.rollback":
        this.discard(control, command.threadId, command.turnIds);
        return true;
      case "turn.start":
        try {
          await this.turnStart(command, file, control);
          if (control.activeTurn(command.threadId)?.turnId === command.turnId && !control.hasStarted(command.turnId)) {
            control.emit({ type: "turn.completed", threadId: command.threadId, turnId: command.turnId, status: "failed", durationMs: 0 });
          }
        } catch (error) {
          if (control.isCancelled(command.turnId)) return true;
          if (control.activeTurn(command.threadId)?.turnId !== command.turnId) return true;
          control.emit({ type: "error", threadId: command.threadId, turnId: command.turnId, message: error instanceof Error ? error.message : "The design partner could not start.", willRetry: false });
          control.emit({ type: "turn.completed", threadId: command.threadId, turnId: command.turnId, status: "failed", durationMs: 0 });
        }
        return true;
      case "turn.steer":
        control.emit({
          type: "error",
          threadId: command.threadId,
          ...(command.turnId ? { turnId: command.turnId } : {}),
          message: "Hearth will send this message when the current design pass ends.",
          code: "steerMissed",
          willRetry: true,
          ...(command.steerId ? { steerId: command.steerId } : {}),
        });
        return true;
      case "turn.interrupt": {
        const clientTurnId = command.turnId ?? control.activeTurn(command.threadId)?.turnId;
        this.replays.get(command.threadId)?.controller.abort();
        if (clientTurnId) control.emit({ type: "turn.completed", threadId: command.threadId, turnId: clientTurnId, status: "interrupted", durationMs: 0 });
        if (clientTurnId && !control.isStarting(clientTurnId)) control.clearCancelled(clientTurnId);
        return true;
      }
      default:
        return false;
    }
  }

  private discard(control: TurnControl, threadId: ThreadId, turnIds: TurnId[]): void {
    const atMs = Date.now();
    for (const turnId of new Set(turnIds.filter(Boolean))) control.emit({ type: "turn.discarded", threadId, turnId, atMs });
  }

  private async turnStart(command: Extract<AgentCommand, { type: "turn.start" }>, file: string, control: TurnControl): Promise<void> {
    if (control.isCancelled(command.turnId)) {
      control.clearStarting(command.turnId);
      control.clearCancelled(command.turnId);
      return;
    }
    control.markStarting(command.turnId);
    try {
      if (command.rollbackTurnIds?.length) {
        this.discard(control, command.threadId, command.rollbackTurnIds);
        if (control.isCancelled(command.turnId)) return;
      }
      control.setActiveTurn(command.threadId, { threadId: command.threadId, turnId: command.turnId, houseId: command.houseId });
      await this.play(file, command.threadId, command.turnId, control);
    } catch (error) {
      if (!control.isCancelled(command.turnId)) throw error;
    } finally {
      control.clearStarting(command.turnId);
      control.clearCancelled(command.turnId);
    }
  }

  private async play(file: string, threadId: ThreadId, turnId: TurnId, control: TurnControl): Promise<void> {
    this.replays.get(threadId)?.controller.abort();
    const controller = new AbortController();
    this.replays.set(threadId, { turnId, controller });
    const events = loadRehearsalFile(file);
    control.emit({ type: "turn.started", threadId, turnId, providerTurn: { provider: "codex", id: `rehearsal-${turnId}` }, atMs: Date.now() });
    await playRehearsal(
      events,
      (event) => control.emit(patchIds(event, threadId, turnId)),
      { speed: Number(process.env.HEARTH_AGENT_REHEARSAL_SPEED ?? 1), signal: controller.signal },
    );
  }
}

/** The commands that are about a design partner's setup and not a conversation: looking again at a partner, signing in to one. */
class PartnerSetupCommands implements ProviderAdapter {
  readonly id = "partner-setup";
  constructor(private readonly controller: ProviderController) {}

  capabilities(): ProviderCapabilities {
    return defineCapabilities({});
  }

  stop(): void {
    this.controller.stop();
  }

  handle(command: AgentCommand): Promise<boolean> {
    return this.controller.handle(command);
  }
}

/** A command for a model that belongs to a partner no adapter could take: say so, and finish the turn, instead of asking ChatGPT to run it. */
class PartnerModelGuard implements ProviderAdapter {
  readonly id = "partner-guard";
  constructor(
    private readonly belongs: (model: string) => boolean,
    private readonly label: (model: string) => string,
  ) {}

  capabilities(): ProviderCapabilities {
    return defineCapabilities({});
  }

  stop(): void {}

  async handle(command: AgentCommand, control: TurnControl): Promise<boolean> {
    if (!("settings" in command) || !this.belongs(command.settings.model)) return false;
    control.emit({
      type: "error",
      threadId: command.threadId,
      ...("turnId" in command ? { turnId: command.turnId } : {}),
      message: `Connect ${this.label(command.settings.model)} to use this model. ChatGPT cannot run it.`,
      willRetry: false,
    });
    if (command.type === "turn.start") {
      control.emit({ type: "turn.completed", threadId: command.threadId, turnId: command.turnId, status: "failed", durationMs: 0 });
    }
    return true;
  }
}

/** The commands that are the host's own, not any provider's. */
class HostCommands implements ProviderAdapter {
  readonly id = "host";
  constructor(
    private readonly actions: {
      refresh: (provider: string | undefined) => Promise<void>;
      review: (command: Extract<AgentCommand, { type: "visual.review" }>) => void;
      setTitle: (threadId: ThreadId, title: string) => void;
    },
  ) {}

  capabilities(): ProviderCapabilities {
    return defineCapabilities({});
  }

  stop(): void {}

  async handle(command: AgentCommand): Promise<boolean> {
    switch (command.type) {
      case "models.list":
        await this.actions.refresh(undefined);
        return true;
      case "provider.refresh":
        await this.actions.refresh(command.provider);
        return true;
      case "visual.review":
        this.actions.review(command);
        return true;
      case "thread.setTitle":
        this.actions.setTitle(command.threadId, command.title);
        return true;
      default:
        return false;
    }
  }
}

function patchIds(event: AgentEvent, threadId: ThreadId, turnId: TurnId): AgentEvent {
  if ("threadId" in event && "turnId" in event) {
    return { ...event, threadId, turnId } as AgentEvent;
  }
  if ("threadId" in event) return { ...event, threadId } as AgentEvent;
  return event;
}
