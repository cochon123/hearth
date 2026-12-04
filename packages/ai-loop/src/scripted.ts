/**
 * A provider that does what a script says, for tests of the loop, the journal and whatever sits on them: no process, no
 * network, no model. It follows the contract the way a real adapter must: it reports only through `control.emit`, it asks the
 * loop whether its turn was stopped, and it never invents an id of the app's.
 */
import type { AgentCommand, AgentEvent } from "./contract";
import type { ProviderAdapter, TurnControl } from "./adapter";
import { defineCapabilities, type ProviderCapabilities } from "./capabilities";
import type { TurnId } from "./ids";

export type ScriptStep =
  | { say: string }
  | { tool: string; args?: unknown }
  | { wait: Promise<unknown> }
  | { fail: string };

export interface ScriptedOptions {
  id?: string;
  capabilities?: ProviderCapabilities;
  /** What to do for each turn, in order of `turn.start`: the last script repeats. */
  scripts?: ScriptStep[][];
  /** Which commands this adapter takes (default: everything about threads and turns). */
  takes?: (command: AgentCommand) => boolean;
}

export class ScriptedAdapter implements ProviderAdapter {
  readonly id: string;
  /** Every command this adapter was given, in order. */
  readonly seen: AgentCommand[] = [];
  /** The result of every house tool the script asked for, in order. */
  readonly toolResults: { tool: string; ok: boolean; text: string }[] = [];
  private readonly scripts: ScriptStep[][];
  private readonly caps: ProviderCapabilities;
  private readonly takes: (command: AgentCommand) => boolean;
  private turns = 0;
  private stopped = false;

  constructor(options: ScriptedOptions = {}) {
    this.id = options.id ?? "scripted";
    this.scripts = options.scripts ?? [[{ say: "Done." }]];
    this.caps = options.capabilities ?? defineCapabilities({
      threads: { canResumeThread: true },
      turns: { emitsTurnStarted: true, emitsTurnCompleted: true, supportsInterrupt: true, supportsSteeringByInterruptRestart: true, terminalStatusQuality: "strong" },
      streaming: { streamsAssistantText: true, emitsMessageCompleted: true },
      tools: { supportsDynamicToolCallbacks: true, emitsToolStarted: true, emitsToolCompleted: true },
    });
    this.takes = options.takes ?? ((command) => "threadId" in command);
  }

  capabilities(): ProviderCapabilities {
    return this.caps;
  }

  stop(): void {
    this.stopped = true;
  }

  async handle(command: AgentCommand, control: TurnControl): Promise<boolean> {
    if (!this.takes(command)) return false;
    this.seen.push(command);
    switch (command.type) {
      case "thread.start":
      case "thread.resume":
        control.emit({
          type: "thread.started",
          threadId: command.threadId,
          providerThread: { provider: "codex", id: `native_${command.threadId}` },
          model: command.settings.model,
          effort: command.settings.effort,
        });
        return true;
      case "turn.start":
        await this.runTurn(command, control);
        return true;
      case "turn.interrupt": {
        const turnId = command.turnId ?? control.activeTurn(command.threadId)?.turnId;
        if (turnId) {
          control.emit({ type: "turn.completed", threadId: command.threadId, turnId, status: "interrupted", durationMs: 0 });
        }
        return true;
      }
      default:
        return true;
    }
  }

  private async runTurn(command: Extract<AgentCommand, { type: "turn.start" }>, control: TurnControl): Promise<void> {
    const script = this.scripts[Math.min(this.turns, this.scripts.length - 1)] ?? [];
    this.turns += 1;
    const { threadId, turnId } = command;
    const stopped = () => this.stopped || control.isCancelled(turnId);
    control.clearStarting(turnId);
    if (stopped()) return;
    control.emit({ type: "turn.started", threadId, turnId, providerTurn: { provider: "codex", id: `native_${turnId}` }, atMs: 0 });
    let n = 0;
    for (const step of script) {
      if (stopped()) return;
      n += 1;
      if ("say" in step) {
        const item = { type: "agentMessage" as const, id: `${turnId}_m${n}`, text: step.say };
        control.emit({ type: "item.started", threadId, turnId, item: { ...item, text: "" }, atMs: 0 });
        control.emit({ type: "item.delta", threadId, turnId, itemId: item.id, stream: "text", delta: step.say });
        control.emit({ type: "item.completed", threadId, turnId, item, atMs: 0 });
      } else if ("tool" in step) {
        const callId = `${turnId}_c${n}`;
        const result = await control.requestTool({ type: "tool.call", threadId, turnId, callId, itemId: callId, tool: step.tool, args: step.args ?? {} });
        this.toolResults.push({ tool: step.tool, ok: result.ok, text: result.text });
      } else if ("wait" in step) {
        await step.wait;
      } else {
        control.emit({ type: "error", threadId, turnId, message: step.fail, willRetry: false });
        control.emit({ type: "turn.completed", threadId, turnId, status: "failed", durationMs: 0, error: { message: step.fail } });
        return;
      }
    }
    if (stopped()) return;
    control.emit({ type: "turn.completed", threadId, turnId, status: "completed", durationMs: 0 });
  }
}

/** Collect every event a supervisor sends, for assertions. */
export function collect(): { events: AgentEvent[]; onEvent: (event: AgentEvent) => void } {
  const events: AgentEvent[] = [];
  return { events, onEvent: (event) => events.push(event) };
}

export type { TurnId };
