/**
 * Claude, as a provider on the loop's contract (step 6, 2b-5): the person's own `claude` program, run once for each turn (and once more for each pass of steering), with the house tools as MCP tools behind a
 * grant for that turn (`tool-grants.ts`). No Agent SDK: the program is the one the person installed and signed in, unmodified.
 *
 * What is the same for every program of the person's own (a conversation's life, a turn's checks and its passes, a stop, a name) is `program-adapter.ts`'s. What is Claude's: its session id (the `claude` program's own,
 * kept so the next turn resumes it), the program that is running, and the model it accepts. What the host knows of Claude that is not a conversation (is it installed, signed in, which models it offers) stays with
 * the provider controller, which this asks.
 */
import path from "node:path";
import { defineCapabilities, type ProviderCapabilities, type TurnControl } from "@hearth/ai-loop";
import type { AgentEvent, AgentSettings, UserInputPart } from "@/agent/contracts";
import { parseProviderModel, type StudioProviderId } from "@/agent/providers";
import { withLanguageInstructions } from "@/agent/tools/language";
import { spawnCliDesignTurn, type CliDesignTurn } from "./cli-design-adapter";
import { ProgramAdapter, type Command, type PassInput, type ProgramConversation } from "./program-adapter";

/** What this asks of the rest of the host: the models Claude offers (and the one the person chose), the sign-in it learned from a turn, and what a program needs to reach the house tools. */
export interface ClaudeHost {
  /** The model and effort the person chose, where they are Claude's; undefined where the choice is another provider's. */
  select(settings: AgentSettings): Promise<{ model: string; effort: string } | undefined>;
  /** The model Claude offers by default, for a conversation that did not name one. */
  defaultModel(): string;
  /** A turn showed that Claude is installed and signed in. */
  signedIn(): void;
  /** A grant for the house tools for this conversation and turn, or undefined where there is nowhere to reach them. */
  grant(threadId: string, turnId: string): { url: string; token: string } | undefined;
  /** A folder of this host's own for a conversation's scratch files. */
  scratch(): string;
  /** A title for a conversation, written by Claude from the person's first message (a one-shot with no tools), or null where it could not be: it never takes long to give up. */
  title(message: string): Promise<string | null>;
}

interface Conversation extends ProgramConversation {
  cli?: CliDesignTurn;
}

export class ClaudeAdapter extends ProgramAdapter<Conversation> {
  readonly id = "claude";

  constructor(private readonly host: ClaudeHost) {
    super();
  }

  capabilities(): ProviderCapabilities {
    return defineCapabilities({
      threads: { canResumeThread: true, exposesNativeThreadId: true },
      // A program is run for each turn, so its end is the turn's end (`weak`: a program that exits cleanly after an error says so only in its result line); a stop kills it.
      turns: {
        emitsTurnStarted: true,
        emitsTurnCompleted: true,
        supportsInterrupt: true,
        // a message sent to a pass that is running is read at its next step, as text and pictures
        supportsActiveSteering: true,
        activeSteeringAcceptsAttachments: true,
        // one that came too late for the pass is read by a new pass of the same turn
        supportsQueuedMessages: true,
        terminalStatusQuality: "weak",
      },
      streaming: { streamsAssistantText: true, streamsReasoning: true, emitsMessageCompleted: true },
      // the house tools are MCP tools behind a grant for the turn
      tools: { supportsMcpTools: true },
      context: { acceptsDeveloperContext: true },
      identity: { nativeThreadIds: "strong" },
    });
  }

  protected providerOf(): StudioProviderId {
    return "claude";
  }

  protected async begin(command: Command<"thread.start"> | Command<"thread.resume">, control: TurnControl): Promise<Conversation | "failed" | null> {
    const { threadId } = command;
    // A conversation's provider is the one it was started with, as it was stored with it (`providerThread`), never the current default: a saved conversation of another provider is not Claude's to take over,
    // and Claude never holds another provider's session id.
    const resumed = command.type === "thread.resume" ? command.providerThread : undefined;
    if (resumed && resumed.provider !== "claude") return null;
    let chosen: Awaited<ReturnType<ClaudeHost["select"]>>;
    try {
      chosen = await this.host.select(command.settings);
    } catch (error) {
      // (the catalog could not be read: a conversation that is being resumed is told, one that is not Claude's is not Claude's to open)
      if (resumed) {
        this.fail(control, threadId, undefined, error);
        return "failed";
      }
      return null;
    }
    if (!resumed && !chosen) return null;
    const resumeId = resumed?.id;
    // The model and effort are Claude's own: a resumed conversation whose settings name another provider's model goes on with Claude's default, and no effort of another provider's.
    const model = chosen?.model ?? this.host.defaultModel();
    const conversation: Conversation = {
      settings: { ...command.settings, model, effort: chosen ? chosen.effort : "" },
      instructions: withLanguageInstructions(command.developerInstructions),
      busy: false,
      steers: [],
      passes: 0,
      ...(resumeId && resumeId !== "new" ? { sessionId: resumeId } : {}),
    };
    this.conversations.set(threadId, conversation);
    this.emitStarted(control, threadId, conversation);
    return conversation;
  }

  protected async chooseForTurn(command: Command<"turn.start">): Promise<{ model: string; effort: string }> {
    // The model is Claude's own, or the turn is refused: a model of another provider (the composer is left on a default that is not this conversation's) is never launched with.
    // (where the catalog cannot be read, a model that says it is Claude's is taken at its word, and any other is not)
    const chosen = await this.host.select(command.settings).catch(() => {
      const named = parseProviderModel(command.settings.model);
      return named.provider === "claude" ? { model: named.model, effort: command.settings.effort } : undefined;
    });
    if (!chosen) throw new Error("This conversation is with Claude, and that model is not. Choose a Claude model, or start a new conversation to use another AI.");
    return chosen;
  }

  protected startPass(control: TurnControl, threadId: string, conversation: Conversation, turnId: string, input: PassInput): void {
    const grant = this.host.grant(threadId, turnId);
    if (!grant) throw new Error("Hearth could not reach the design helper.");
    conversation.cli = spawnCliDesignTurn({
      scratch: path.join(this.host.scratch(), "claude", Buffer.from(threadId).toString("hex")),
      mcpUrl: grant.url,
      token: grant.token,
      threadId,
      turnId,
      ...(input.itemScope ? { itemScope: input.itemScope } : {}),
      ...(conversation.turnStartedAt !== undefined ? { startedAt: conversation.turnStartedAt } : {}),
      houseContext: input.houseContext,
      parts: [...input.parts, ...(input.contextImages ?? [])],
      settings: conversation.settings,
      developerInstructions: conversation.instructions,
      ...(conversation.sessionId ? { resumeId: conversation.sessionId } : {}),
      onSessionId: (id) => {
        if (conversation.sessionId === id) return;
        conversation.sessionId = id;
        this.emitStarted(control, threadId, conversation);
        this.host.signedIn();
      },
      onEvent: (event: AgentEvent) => {
        // (the program that ended is not the one a new pass will have started: it is let go before the new pass is begun)
        if (event.type === "turn.completed" && conversation.activeTurnId === event.turnId) conversation.cli = undefined;
        this.onPassEvent(control, threadId, conversation, event);
      },
    });
  }

  protected stopPass(conversation: Conversation): void {
    conversation.cli?.stop();
  }

  /** The running pass reads it at its next step. */
  protected steerRunningPass(conversation: Conversation, parts: UserInputPart[]): boolean {
    return conversation.cli?.steer(parts) ?? false;
  }

  protected dropConversation(_threadId: string, conversation: Conversation): void {
    conversation.cli?.stop();
  }

  protected generateTitle(_conversation: Conversation, message: string): Promise<string | null> {
    return this.host.title(message);
  }
}
