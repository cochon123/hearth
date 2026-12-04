import {
  defineCapabilities,
  type AgentCommand,
  type ProviderAdapter,
  type TurnControl,
} from "@hearth/ai-loop";
import { rehearsalPlayTimes, seedRehearsalTurn } from "./parse";
import { practiceRecording } from "./practice-recording";

type Start = Extract<AgentCommand, { type: "turn.start" }>;

const practiceActions = new Set(["editor_select", "architecture_add_wall", "architecture_add_room", "editor_focus", "house_validate"]);

/** Plays the bundled recording through the tools lent by the running turn. */
export class PracticeAdapter implements ProviderAdapter {
  readonly id = "practice";
  private readonly running = new Map<string, { turn: string; cancel: AbortController }>();

  constructor(private readonly offline = false) {}

  capabilities() {
    return defineCapabilities({
      turns: { emitsTurnStarted: true, emitsTurnCompleted: true, supportsInterrupt: true, terminalStatusQuality: "strong" },
    });
  }

  stop(): void {
    for (const { cancel } of this.running.values()) cancel.abort();
  }

  async handle(command: AgentCommand, control: TurnControl): Promise<boolean> {
    switch (command.type) {
      case "thread.start":
      case "thread.resume":
        return this.offline || Boolean(command.settings.practice);
      case "turn.start":
        if (!this.offline && !command.settings.practice) return false;
        void this.play(command, control);
        return true;
      case "turn.interrupt": {
        const running = this.running.get(command.threadId);
        if (!running) return false;
        if (!command.turnId || command.turnId === running.turn) running.cancel.abort();
        return true;
      }
      case "turn.steer": {
        const running = this.running.get(command.threadId);
        if (!running) return false;
        control.emit({
          type: "error", threadId: command.threadId, turnId: running.turn, steerId: command.steerId,
          code: "steerMissed", message: "Hearth will send this message when the current design pass ends.", willRetry: true,
        });
        return true;
      }
      default:
        return false;
    }
  }

  private async play(command: Start, control: TurnControl): Promise<void> {
    const { threadId, turnId } = command;
    const cancel = new AbortController();
    this.running.set(threadId, { turn: turnId, cancel });
    const at = Date.now();
    let status: "completed" | "failed" | "interrupted" = "completed";
    try {
      // The recording was written for the initial request. A service follow-up
      // must not repeat its edits. The service will check what still needs work.
      const rows = seedRehearsalTurn(command.input.length ? practiceRecording : [], {
        threadId, turnId, parts: command.input, model: command.settings.model, effort: command.settings.effort,
      });
      const times = rehearsalPlayTimes(rows);
      control.emit({
        type: "turn.started", threadId, turnId, atMs: at,
        providerTurn: { provider: "codex", id: turnId },
      });
      for (let i = 0; i < rows.length; i += 1) {
        if (cancel.signal.aborted || control.isCancelled(turnId)) break;
        const wait = times[i]! - (Date.now() - at);
        if (wait > 0) await delay(wait, cancel.signal);
        if (cancel.signal.aborted || control.isCancelled(turnId)) break;
        const { event } = rows[i]!;
        if (event.type === "turn.started" || event.type === "turn.completed") continue;
        if (event.type === "tool.call") {
          // No tools other than the recorded local design and screen actions
          // are offered by this adapter. Their authority ends with this turn.
          if (!practiceActions.has(event.tool) || !command.houseId) continue;
          const result = await control.requestTool({ ...event, houseId: command.houseId });
          if (!result.ok && event.tool.startsWith("architecture_")) {
            status = "failed";
            control.emit({
              type: "error", threadId, turnId, willRetry: false,
              message: "The practice change could not be made on this house. Try the sample house.",
            });
            break;
          }
        } else {
          control.emit(event);
        }
      }
      if (cancel.signal.aborted || control.isCancelled(turnId)) status = "interrupted";
    } catch {
      status = "failed";
    } finally {
      this.running.delete(threadId);
      control.clearStarting(turnId);
      control.clearCancelled(turnId);
      control.emit({ type: "turn.completed", threadId, turnId, status, durationMs: Date.now() - at });
    }
  }
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}
