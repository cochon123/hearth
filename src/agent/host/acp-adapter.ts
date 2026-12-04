/**
 * The ACP agents (Grok Build, the older Cursor, OpenCode, Antigravity), as providers on the loop's contract (step 6, 2b-5): the person's own program, started as `<program> acp` (or the argument set that agent takes,
 * `acpSpawnArgs`), kept for the whole conversation, and given the house tools as an MCP server behind the conversation's grant (`tool-grants.ts`). No SDK: Cursor is `cursor-agent acp`, not `@cursor/sdk`.
 *
 * One adapter fronts all four, with one capability record, because what differs between them is not a capability: it is which method signs in, which arguments start the program and how the model list is read, and
 * those live in `AcpDesignSession` (which talks to the program), chosen there by the provider's name. What is the same for every program of the person's own (a conversation's life, a turn's checks and its passes, a
 * stop, a name) is `program-adapter.ts`'s. What is the ACP agents': a session kept for the whole conversation and opened while the person's message is already shown, the model each accepts, and a message that no
 * pass can read as it works (an ACP agent reads nothing mid-pass, so the pass is cut short and a new pass of the same turn carries it).
 *
 * What the host knows of these providers that is not a conversation (are they installed, signed in, which models each offers) stays with the provider controller, which this asks through `AcpHost`.
 */
import path from "node:path";
import { defineCapabilities, type ProviderCapabilities, type TurnControl } from "@hearth/ai-loop";
import type { AgentCommand, AgentEvent, AgentSettings, HearthModelInfo, UserInputPart } from "@/agent/contracts";
import { parseProviderModel, type StudioProviderId } from "@/agent/providers";
import { withLanguageInstructions } from "@/agent/tools/language";
import { AcpDesignSession, type AcpProvider } from "./acp-design-adapter";
import { ProgramAdapter, type Command, type PassInput, type ProgramConversation } from "./program-adapter";

export const ACP_PROVIDERS: readonly AcpProvider[] = ["cursor", "grok", "opencode", "antigravity"];

export function isAcpProvider(provider: string | undefined): provider is AcpProvider {
  return ACP_PROVIDERS.includes(provider as AcpProvider);
}

/** What this asks of the rest of the host. */
export interface AcpHost {
  /** The partner, model and effort the person's choice names (any partner, as the catalogs know them), or undefined where it names none (Codex's choice). It may look at the catalogs again, which takes a moment. */
  select(settings: AgentSettings): Promise<{ provider: StudioProviderId; model: string; effort?: string } | undefined>;
  /** The model a provider offers by default, for a conversation that did not name one. */
  defaultModel(provider: AcpProvider): string;
  /** A session opened, which shows the program is installed and signed in. */
  signedIn(provider: AcpProvider): void;
  /** The models the program says it offers (to the catalog). */
  models(provider: AcpProvider, models: HearthModelInfo[]): void;
  /** The program asked the person to sign in at an address. */
  authUrl(url: string): void;
  /** A grant for the house tools for this conversation, or undefined where there is nowhere to reach them. */
  grant(threadId: string): { url: string; token: string } | undefined;
  /** A folder of this host's own for the programs' scratch files. */
  scratch(): string;
  /** A conversation's session ended (it was deleted, its start failed, the host stopped): what it was given to reach the house tools ends with it. */
  sessionEnded(threadId: string): void;
  /** A title for a conversation, written by the program the conversation is with, from the person's first message (a one-shot with no house tools), or null where it could not be: it never takes long to give up. */
  title(provider: AcpProvider, message: string): Promise<string | null>;
}

/** What the adapter uses of a session: `AcpDesignSession` is one; tests give their own. */
export interface AcpSession {
  readonly closed?: boolean;
  start(resumeId?: string): Promise<string>;
  prompt(
    turnId: string,
    settings: AgentSettings,
    parts: UserInputPart[],
    context: string,
    instructions: string,
    contextImages?: Extract<UserInputPart, { type: "image" }>[],
    continuation?: { itemScope: string; startedAt?: number },
  ): Promise<void>;
  interrupt(): void | Promise<void>;
  cutShortForSteer(): boolean;
  answer(requestId: string, answers: Record<string, { answers: string[] }>): boolean;
  hasPendingQuestion(): boolean;
  stop(): void;
}

export interface AcpSessionInput {
  provider: AcpProvider;
  threadId: string;
  scratch: string;
  mcpUrl: string;
  token: string;
  onEvent: (event: AgentEvent) => void;
}

interface Conversation extends ProgramConversation {
  provider: AcpProvider;
  session?: AcpSession;
  /** Settles when the session has opened (and rejects when it could not). */
  ready: Promise<void>;
}

export class AcpAdapter extends ProgramAdapter<Conversation> {
  readonly id = "acp";

  constructor(
    private readonly host: AcpHost,
    private readonly openSession: (input: AcpSessionInput) => AcpSession = (input) => new AcpDesignSession({
      provider: input.provider,
      threadId: input.threadId,
      scratch: input.scratch,
      mcpUrl: input.mcpUrl,
      token: input.token,
      onModels: (models) => host.models(input.provider, models),
      onEvent: input.onEvent,
      onAuthUrl: (url) => host.authUrl(url),
    }),
  ) {
    super();
  }

  capabilities(): ProviderCapabilities {
    return defineCapabilities({
      // the program's session is resumed (`session/resume`, or `session/load` where that is all it has) and has an id of its own
      threads: { canResumeThread: true, exposesNativeThreadId: true },
      turns: {
        emitsTurnStarted: true,
        emitsTurnCompleted: true,
        supportsInterrupt: true,
        // a message sent while a pass runs cannot be read by it: the pass is cut short and a new pass of the same turn carries the message
        supportsSteeringByInterruptRestart: true,
        // (a stop kills no process: the session is asked to cancel, and its answer ends the turn; a program that dies ends it without one)
        terminalStatusQuality: "weak",
      },
      streaming: { streamsAssistantText: true, streamsReasoning: true, emitsMessageCompleted: true },
      tools: { supportsMcpTools: true },
      // a plan the program reports is shown, and a permission it asks for is a question the person answers
      planning: { emitsPlanUpdated: true, supportsStructuredQuestions: true },
      context: { acceptsDeveloperContext: true },
      identity: { nativeThreadIds: "strong" },
    });
  }

  hasPendingQuestion(): boolean {
    return [...this.conversations.values()].some((conversation) => conversation.session?.hasPendingQuestion() ?? false);
  }

  async handle(command: AgentCommand, control: TurnControl): Promise<boolean> {
    if (command.type === "question.answer") {
      for (const conversation of this.conversations.values()) if (conversation.session?.answer(command.requestId, command.answers)) return true;
      return false;
    }
    return super.handle(command, control);
  }

  protected providerOf(conversation: Conversation): StudioProviderId {
    return conversation.provider;
  }

  /** A start for a conversation that is open: it says again that it has started, once its session has (and not for another provider's model). */
  protected async startedAgain(command: Command<"thread.start"> | Command<"thread.resume">, known: Conversation, control: TurnControl): Promise<boolean> {
    const { threadId } = command;
    try {
      const selected = await this.host.select(command.settings);
      if (selected && selected.provider !== known.provider && command.type !== "thread.resume") return this.fail(control, threadId, undefined, new Error("Start a new conversation to switch AI providers."));
    } catch (error) {
      return this.fail(control, threadId, undefined, error);
    }
    try {
      await this.ensureSession(control, threadId, known);
    } catch (error) {
      return this.fail(control, threadId, undefined, error);
    }
    this.emitStarted(control, threadId, known);
    return true;
  }

  protected async begin(command: Command<"thread.start"> | Command<"thread.resume">, control: TurnControl, registered: (conversation: Conversation) => void): Promise<Conversation | "failed" | null> {
    const { threadId } = command;
    // A conversation's provider is the one it was started with, as it was stored with it (`providerThread`), never the current default: a saved conversation of another provider (Claude's, ChatGPT's) is not
    // for these to take over, and none of them holds another provider's session id.
    const resumed = command.type === "thread.resume" ? command.providerThread : undefined;
    if (resumed && !isAcpProvider(resumed.provider)) return null;
    let selected: Awaited<ReturnType<AcpHost["select"]>>;
    try {
      selected = await this.host.select(command.settings);
    } catch (error) {
      // (the catalog could not be read: a conversation that is being resumed is told, any other is not ours to open)
      if (resumed) {
        this.fail(control, threadId, undefined, error);
        return "failed";
      }
      return null;
    }
    const provider = resumed ? (resumed.provider as AcpProvider) : isAcpProvider(selected?.provider) ? selected.provider : undefined;
    if (!provider) return null;
    // The model and effort are the provider's own: where the settings name another's (the default moved to another provider since), the conversation goes on with its provider's default, and no effort of another's.
    const mine = selected?.provider === provider ? selected : undefined;
    const conversation: Conversation = {
      provider,
      settings: { ...command.settings, model: mine?.model ?? this.host.defaultModel(provider), effort: mine ? mine.effort ?? command.settings.effort : "" },
      instructions: withLanguageInstructions(command.developerInstructions),
      ready: Promise.resolve(),
      busy: false,
      steers: [],
      passes: 0,
      ...(resumed && resumed.id !== "new" ? { sessionId: resumed.id } : {}),
    };
    this.conversations.set(threadId, conversation);
    conversation.ready = this.connect(control, threadId, conversation);
    registered(conversation);
    try {
      await conversation.ready;
      this.emitStarted(control, threadId, conversation);
    } catch (error) {
      if (this.conversations.get(threadId) === conversation) this.conversations.delete(threadId);
      this.fail(control, threadId, undefined, error);
      return "failed";
    }
    return conversation;
  }

  /** Open or reconnect the same provider session with a grant for that connection. */
  private async connect(control: TurnControl, threadId: string, conversation: Conversation): Promise<void> {
    if (conversation.session) {
      conversation.session.stop();
      this.host.sessionEnded(threadId);
    }
    const { provider } = conversation;
    try {
      const grant = this.host.grant(threadId);
      if (!grant) throw new Error("Hearth could not reach the design helper for house changes.");
      const session = this.openSession({
        provider,
        threadId,
        scratch: path.join(this.host.scratch(), provider, Buffer.from(threadId).toString("hex")),
        mcpUrl: grant.url,
        token: grant.token,
        onEvent: (event) => this.onPassEvent(control, threadId, conversation, event),
      });
      conversation.session = session;
      conversation.sessionId = await session.start(conversation.sessionId);
      this.host.signedIn(provider);
    } catch (error) {
      conversation.session?.stop();
      this.host.sessionEnded(threadId);
      throw error;
    }
  }

  private ensureSession(control: TurnControl, threadId: string, conversation: Conversation): Promise<void> {
    if (conversation.session?.closed) conversation.ready = this.connect(control, threadId, conversation);
    return conversation.ready;
  }

  /** A turn for a conversation that was never opened here: one for one of these providers' models is told to open one (any other is not ours). */
  protected async turnWithoutConversation(command: Command<"turn.start">, control: TurnControl): Promise<boolean> {
    const { threadId, turnId } = command;
    const selected = await this.host.select(command.settings).catch(() => undefined);
    if (!selected || !isAcpProvider(selected.provider)) return false;
    if (control.isCancelled(turnId)) control.emit({ type: "turn.completed", threadId, turnId, status: "interrupted", durationMs: 0 });
    else this.fail(control, threadId, turnId, new Error("Open a new conversation to connect this AI."));
    control.clearStarting(turnId);
    control.clearCancelled(turnId);
    return true;
  }

  protected async chooseForTurn(command: Command<"turn.start">, conversation: Conversation): Promise<{ model: string; effort: string }> {
    // (where the catalog cannot be read, a model that says it is this provider's is taken at its word, and any other is not)
    const selected = await this.host.select(command.settings).catch(() => {
      const named = parseProviderModel(command.settings.model);
      return named.provider === conversation.provider ? { provider: named.provider, model: named.model, effort: command.settings.effort } : undefined;
    });
    // The model is this conversation's provider's own, or the turn is refused: another provider's model (the composer was left on a default that is not this conversation's) is never launched with.
    if (selected?.provider !== conversation.provider) throw new Error("Start a new conversation to switch AI providers.");
    return { model: selected.model, effort: selected.effort ?? command.settings.effort };
  }

  protected waitUntilReady(control: TurnControl, threadId: string, conversation: Conversation): Promise<void> {
    return this.ensureSession(control, threadId, conversation);
  }

  protected async startPass(_control: TurnControl, _threadId: string, conversation: Conversation, turnId: string, input: PassInput): Promise<void> {
    if (!conversation.session) throw new Error("Open a conversation before starting a design.");
    await conversation.session.prompt(turnId, conversation.settings, input.parts, input.houseContext, conversation.instructions, input.contextImages, {
      itemScope: input.itemScope ?? turnId,
      startedAt: conversation.turnStartedAt,
    });
  }

  /** (a pass that is running ends the turn itself, through its session) */
  protected stopPass(conversation: Conversation): void | Promise<void> {
    return conversation.session?.interrupt();
  }

  /** These programs cannot read a message mid-pass. */
  protected steerRunningPass(): boolean {
    return false;
  }

  /** So the running pass is cut short, and a new pass of the same turn carries the message. */
  protected afterQueuedSteer(conversation: Conversation): void {
    conversation.session?.cutShortForSteer();
  }

  protected dropConversation(threadId: string, conversation: Conversation): void {
    conversation.session?.stop();
    this.host.sessionEnded(threadId);
  }

  protected generateTitle(conversation: Conversation, message: string): Promise<string | null> {
    return this.host.title(conversation.provider, message);
  }
}
