/**
 * What every provider that is a program of the person's own does the same way on the loop's contract (step 6, 2b-5): Claude (`claude-adapter.ts`, a program run for each turn) and the ACP agents (`acp-adapter.ts`,
 * a program kept for the whole conversation). Both were written apart and repeated each other; this is the part that was the same.
 *
 * It owns a conversation's life and a turn's: opening it before anything is awaited (what arrives for it meanwhile waits, and is never refused or dropped), a turn's checks and its first message shown at once, the pass
 * that runs it and the new pass of the same turn that carries messages the running one could not read, a stop (before a turn, during a pass, before the session has opened), a failure, a conversation's name, and a
 * conversation's end (deleted, or the host stopping). What a provider says for itself is what is abstract here: how a conversation is opened and which model is its own, how a pass is started and stopped, whether a
 * message can be read by a pass that is running, and how a title is written.
 */
import { type ProviderAdapter, type ProviderCapabilities, type TurnControl } from "@hearth/ai-loop";
import type { AgentCommand, AgentEvent, AgentSettings, UserInputPart } from "@/agent/contracts";
import { providerModelId, type StudioProviderId } from "@/agent/providers";
import { titleFromFirstWords } from "./thread-title";

export type Command<T extends AgentCommand["type"]> = Extract<AgentCommand, { type: T }>;

/** What a conversation is to the loop, whichever program it is with. A provider adds what it keeps of its own (a session, a program that is running, the program's own id). */
export interface ProgramConversation {
  settings: AgentSettings;
  instructions: string;
  /** The program's own id for the conversation, once it said it. */
  sessionId?: string;
  busy: boolean;
  activeTurnId?: string;
  turnStartedAt?: number;
  /** Messages that arrived while the running pass could not read them: a new pass of the same turn carries them. */
  steers: { parts: UserInputPart[]; steerId?: string }[];
  passes: number;
  /** The person's first message, and whether the conversation has a name: it is named once its first turn completes. */
  firstText?: string;
  titled?: boolean;
}

/** What a pass is given: the first message of a turn, or the messages that came too late for the pass before it. */
export interface PassInput {
  parts: UserInputPart[];
  houseContext: string;
  contextImages?: Extract<UserInputPart, { type: "image" }>[];
  /** Later passes keep their messages apart from the first one's. */
  itemScope?: string;
}

export abstract class ProgramAdapter<C extends ProgramConversation> implements ProviderAdapter {
  abstract readonly id: string;
  protected readonly conversations = new Map<string, C>();
  /** A conversation that is being opened, from the moment its start arrives: what is sent for it meanwhile waits for it (null where it turned out not to be this adapter's). */
  private readonly opening = new Map<string, Promise<C | null>>();
  protected stopped = false;

  abstract capabilities(): ProviderCapabilities;

  // --- what a provider says for itself ---------------------------------------------------------------------------

  /**
   * The conversation this command opens, "failed" where it was this adapter's and could not be opened (it has said so), or null where it is not this adapter's to open. A conversation's provider is the one it was
   * started with, as it was stored with it (`providerThread`), never the current default. `registered` may be called as soon as the conversation exists, so that what waits for it goes on (a provider whose
   * session takes seconds to open does not make the person's message wait for it); otherwise the conversation registers when this returns.
   */
  protected abstract begin(command: Command<"thread.start"> | Command<"thread.resume">, control: TurnControl, registered: (conversation: C) => void): Promise<C | "failed" | null>;
  protected abstract providerOf(conversation: C): StudioProviderId;
  /** The model and effort a turn goes with, which must be this conversation's provider's own: otherwise this throws what the person is told, and the turn is refused instead of launching a program with another's model. */
  protected abstract chooseForTurn(command: Command<"turn.start">, conversation: C): Promise<{ model: string; effort: string }>;
  /** Start a pass. It throws (or, being asynchronous, rejects) where it cannot be started. Its events go to `onPassEvent`. */
  protected abstract startPass(control: TurnControl, threadId: string, conversation: C, turnId: string, input: PassInput): void | Promise<void>;
  /** Ask the running pass to stop. Whether or not it ends the turn by its own event, the turn is ended here if it is still running. */
  protected abstract stopPass(conversation: C): void | Promise<void>;
  /** Hand a message to the running pass, if it can read it as it works. False where it cannot: the message then waits for a new pass of the same turn. */
  protected abstract steerRunningPass(conversation: C, parts: UserInputPart[]): boolean;
  /** The conversation is going (deleted, or the host is stopping): whatever it holds that is running ends. */
  protected abstract dropConversation(threadId: string, conversation: C): void;
  /** A title for the conversation, written by the program from the person's first message, or null where it cannot be. Never more than a moment: where this gives none, the person's own first words are the title. */
  protected abstract generateTitle(conversation: C, message: string): Promise<string | null>;

  /** A message was queued for a new pass: a provider that must end the running pass for it does it here. */
  protected afterQueuedSteer(conversation: C): void {
    void conversation;
  }
  /** Before a turn's first pass: a provider whose session is still opening waits for it. */
  protected async waitUntilReady(control: TurnControl, threadId: string, conversation: C): Promise<void> {
    void control;
    void threadId;
    void conversation;
  }
  /** A turn for a conversation that was never opened here: whether it is this adapter's to answer (and it has), or not. */
  protected async turnWithoutConversation(command: Command<"turn.start">, control: TurnControl): Promise<boolean> {
    void command;
    void control;
    return false;
  }
  /** A start for a conversation that is already open here: it says again that it has started. */
  protected async startedAgain(command: Command<"thread.start"> | Command<"thread.resume">, known: C, control: TurnControl): Promise<boolean> {
    this.emitStarted(control, command.threadId, known);
    return true;
  }

  // --- the conversation ------------------------------------------------------------------------------------------

  stop(): void {
    this.stopped = true;
    for (const [threadId, conversation] of this.conversations) this.dropConversation(threadId, conversation);
    this.conversations.clear();
  }

  /** The person deleted this conversation: it is dropped, unless a turn is running on it (that turn is not cut off by a deletion). */
  forget(threadId: string): void {
    const conversation = this.conversations.get(threadId);
    if (!conversation || conversation.busy) return;
    this.dropConversation(threadId, conversation);
    this.conversations.delete(threadId);
  }

  /** A person set this conversation's title: it needs none of the program's. */
  markTitled(threadId: string): void {
    const conversation = this.conversations.get(threadId);
    if (conversation) conversation.titled = true;
  }

  /** Is this conversation this adapter's? (It is once it was begun here.) */
  owns(threadId: string): boolean {
    return this.conversations.has(threadId);
  }

  async handle(command: AgentCommand, control: TurnControl): Promise<boolean> {
    if (!("threadId" in command)) return false;
    if (command.type === "thread.start" || command.type === "thread.resume") return this.open(command, control);
    // A conversation that is still being opened is waited for: a request sent right behind its start (the window sends both at once) is neither refused nor dropped.
    const opening = this.opening.get(command.threadId);
    const known = opening ? await opening : this.conversations.get(command.threadId);
    if (command.type === "turn.start") return this.startTurn(command, known ?? undefined, control);
    if (!known) return false;
    switch (command.type) {
      case "turn.interrupt":
        await this.interrupt(command, known, control);
        return true;
      case "turn.steer":
        this.steer(command, known, control);
        return true;
      case "thread.rollback":
        this.fail(control, command.threadId, undefined, new Error("This AI cannot rewind a conversation. Continue with a new message."));
        return true;
      default:
        return false;
    }
  }

  private async open(command: Command<"thread.start"> | Command<"thread.resume">, control: TurnControl): Promise<boolean> {
    const { threadId } = command;
    const earlier = this.opening.get(threadId);
    if (earlier) {
      await earlier;
      return this.open(command, control);
    }
    const known = this.conversations.get(threadId);
    if (known) return this.startedAgain(command, known, control);
    // Registered before anything is awaited: from here on, what arrives for this conversation waits for it, until it is a conversation (or turns out not to be this adapter's).
    let settle!: (conversation: C | null) => void;
    this.opening.set(threadId, new Promise<C | null>((resolve) => { settle = resolve; }));
    let done = false;
    const registered = (conversation: C | null) => {
      if (done) return;
      done = true;
      this.opening.delete(threadId);
      settle(conversation);
    };
    let opened: C | "failed" | null = null;
    try {
      opened = await this.begin(command, control, registered);
    } finally {
      registered(opened && opened !== "failed" ? opened : null);
    }
    return opened !== null;
  }

  protected emitStarted(control: TurnControl, threadId: string, conversation: C): void {
    const provider = this.providerOf(conversation);
    control.emit({
      type: "thread.started",
      threadId,
      providerThread: { provider, id: conversation.sessionId ?? "new" },
      model: providerModelId(provider, conversation.settings.model),
      effort: conversation.settings.effort,
    });
  }

  // --- a turn ----------------------------------------------------------------------------------------------------

  protected fail(control: TurnControl, threadId: string, turnId: string | undefined, error: unknown): boolean {
    control.emit({ type: "error", threadId, ...(turnId ? { turnId } : {}), message: error instanceof Error ? error.message : "The design partner could not connect.", willRetry: false });
    if (turnId) control.emit({ type: "turn.completed", threadId, turnId, status: "failed", durationMs: 0 });
    return true;
  }

  /** The turn is over before a pass can finish. Unread messages go back on failure and are dropped on a stop. */
  protected endTurn(control: TurnControl, threadId: string, conversation: C, turnId: string, status: "interrupted" | "failed"): void {
    if (conversation.activeTurnId !== turnId) return;
    if (status === "failed") {
      for (const steer of conversation.steers) this.missSteer(control, threadId, turnId, steer.steerId);
    }
    conversation.activeTurnId = undefined;
    conversation.busy = false;
    conversation.steers = [];
    control.clearCancelled(turnId);
    control.emit({ type: "turn.completed", threadId, turnId, status, durationMs: 0 });
  }

  protected failTurn(control: TurnControl, threadId: string, conversation: C, turnId: string, error: unknown): void {
    control.emit({ type: "error", threadId, turnId, message: error instanceof Error ? error.message : "The design partner could not continue.", willRetry: false });
    this.endTurn(control, threadId, conversation, turnId, "failed");
  }

  private async startTurn(command: Command<"turn.start">, known: C | undefined, control: TurnControl): Promise<boolean> {
    const { threadId, turnId } = command;
    if (!known) return this.turnWithoutConversation(command, control);
    try {
      const chosen = await this.chooseForTurn(command, known);
      // (a stop that arrived while the turn was being admitted: the loop remembered it)
      if (control.isCancelled(turnId)) {
        control.emit({ type: "turn.completed", threadId, turnId, status: "interrupted", durationMs: 0 });
        return true;
      }
      if (command.rollbackTurnIds?.length) throw new Error("This AI cannot rewind a conversation. Continue with a new message.");
      if (known.busy || known.activeTurnId) throw new Error("Wait for the current design pass to finish.");
      known.busy = true;
      known.activeTurnId = turnId;
      known.steers = [];
      known.passes = 1;
      known.firstText ??= command.input.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
      known.settings = { ...command.settings, model: chosen.model, effort: chosen.effort };
      // The person's message shows at once: opening a program's session can take seconds on the first message.
      known.turnStartedAt = Date.now();
      control.emit({ type: "turn.started", threadId, turnId, atMs: known.turnStartedAt });
      control.emit({ type: "item.started", threadId, turnId, atMs: known.turnStartedAt, item: { type: "userMessage", id: `user_${turnId}`, parts: command.input } });
      await this.waitUntilReady(control, threadId, known);
      // a stop (or the host's end) came while the session opened: the turn was ended then
      if (known.activeTurnId !== turnId) return true;
      if (control.isCancelled(turnId)) {
        this.endTurn(control, threadId, known, turnId, "interrupted");
        return true;
      }
      // Messages sent while the session opened join the first pass.
      const early = known.steers;
      known.steers = [];
      this.launch(control, threadId, known, turnId, {
        parts: [...command.input, ...early.flatMap((steer) => steer.parts)],
        houseContext: command.houseContext,
        contextImages: command.contextImages,
      }, (error) => {
        for (const steer of early) this.missSteer(control, threadId, turnId, steer.steerId);
        this.failTurn(control, threadId, known, turnId, error);
      });
    } catch (error) {
      if (control.isCancelled(turnId)) {
        if (known.activeTurnId === turnId) this.endTurn(control, threadId, known, turnId, "interrupted");
        else control.emit({ type: "turn.completed", threadId, turnId, status: "interrupted", durationMs: 0 });
      } else if (known.activeTurnId === turnId) {
        this.failTurn(control, threadId, known, turnId, error);
      } else {
        // refused before it began (a conversation that is still busy, a rewind this cannot do, another provider's model): a turn that is running is not touched
        this.fail(control, threadId, turnId, error);
      }
    } finally {
      control.clearStarting(turnId);
      control.clearCancelled(turnId);
    }
    return true;
  }

  /** One run of the program on this turn. A pass that cannot be started is told to `onError`, whether it throws or rejects. */
  private launch(control: TurnControl, threadId: string, conversation: C, turnId: string, input: PassInput, onError: (error: unknown) => void): void {
    try {
      const running = this.startPass(control, threadId, conversation, turnId, input);
      if (running) void running.catch(onError);
    } catch (error) {
      onError(error);
    }
  }

  /** What a pass says. Its end is the turn's, unless messages came too late for it: a new pass of the same turn reads them. */
  protected onPassEvent(control: TurnControl, threadId: string, conversation: C, event: AgentEvent): void {
    if (event.type !== "turn.completed") {
      control.emit(event);
      return;
    }
    // (the end of a turn this conversation is no longer running, such as one a stop already ended, is not told twice)
    if (conversation.activeTurnId !== event.turnId) return;
    const turnId = event.turnId;
    const steers = conversation.steers;
    conversation.steers = [];
    // Messages that were not read by the pass are read by a new pass of the same turn (the house may have changed meanwhile: the AI looks again with its tools).
    if (event.status === "completed" && steers.length > 0 && !this.stopped) {
      conversation.passes += 1;
      this.launch(control, threadId, conversation, turnId, {
        parts: steers.flatMap((steer) => steer.parts),
        houseContext: "",
        itemScope: `${turnId}_pass${conversation.passes}`,
      }, (error) => {
        for (const steer of steers) this.missSteer(control, threadId, turnId, steer.steerId);
        this.failTurn(control, threadId, conversation, turnId, error);
      });
      return;
    }
    // The pass failed before reading them: the window that sent them sends them again. A stop drops them.
    if (event.status === "failed") for (const steer of steers) this.missSteer(control, threadId, turnId, steer.steerId);
    conversation.activeTurnId = undefined;
    conversation.busy = false;
    control.clearCancelled(turnId);
    control.emit(event);
    if (event.status === "completed") void this.title(control, threadId, conversation);
  }

  /**
   * A conversation is named once its first turn has completed: by the program, from what the person asked (a one-shot with no house tools), and where that fails, or takes too long, or nothing can be made of it,
   * from the person's own first words. It is never left without a name, and no AI is needed for one.
   */
  private async title(control: TurnControl, threadId: string, conversation: C): Promise<void> {
    const message = conversation.firstText?.trim();
    if (!message || conversation.titled) return;
    conversation.titled = true;
    let title: string | null = null;
    try {
      title = await this.generateTitle(conversation, message);
    } catch {
      title = null;
    }
    title ??= titleFromFirstWords(message);
    // (a person who named it meanwhile is not overwritten: `markTitled` is only ever set by them or by this)
    if (title && !this.stopped && this.conversations.get(threadId) === conversation) control.emit({ type: "thread.title", threadId, title });
  }

  private async interrupt(command: Command<"turn.interrupt">, conversation: C, control: TurnControl): Promise<void> {
    const turnId = conversation.activeTurnId;
    if (!turnId || (command.turnId && command.turnId !== turnId)) {
      // a stop that arrived before its turn did: the loop remembered it, and the turn is ended now
      if (command.turnId && !control.isStarting(command.turnId)) {
        if (control.isPreCancelled(command.turnId)) control.emit({ type: "turn.completed", threadId: command.threadId, turnId: command.turnId, status: "interrupted", durationMs: 0 });
        control.clearCancelled(command.turnId);
      }
      return;
    }
    // (a pass that is running may end the turn itself, through its own event; where none is, because it has not begun, the turn is ended here)
    await this.stopPass(conversation);
    this.endTurn(control, command.threadId, conversation, turnId, "interrupted");
  }

  /** The message shows at once. A pass that can read it as it works does; otherwise a new pass of the same turn carries it. */
  private steer(command: Command<"turn.steer">, conversation: C, control: TurnControl): void {
    const turnId = conversation.activeTurnId;
    if (!turnId || (command.turnId && command.turnId !== turnId)) {
      this.missSteer(control, command.threadId, command.turnId, command.steerId);
      return;
    }
    const parts = command.input.filter((part) => part.type !== "text" || part.text.trim().length > 0);
    if (parts.length === 0) return;
    if (!this.steerRunningPass(conversation, parts)) {
      conversation.steers.push({ parts, ...(command.steerId ? { steerId: command.steerId } : {}) });
      this.afterQueuedSteer(conversation);
    }
    control.emit({ type: "item.started", threadId: command.threadId, turnId, atMs: Date.now(), item: { type: "userMessage", id: `user_${turnId}_steer_${Date.now()}`, parts } });
  }

  protected missSteer(control: TurnControl, threadId: string, turnId: string | undefined, steerId: string | undefined): void {
    control.emit({
      type: "error",
      threadId,
      ...(turnId ? { turnId } : {}),
      message: "Hearth will send this message when the current design pass ends.",
      code: "steerMissed",
      willRetry: true,
      ...(steerId ? { steerId } : {}),
    });
  }
}
