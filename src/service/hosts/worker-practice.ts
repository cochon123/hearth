import { agentCommandSchema, Journal, KvJournalStore, TurnSupervisor, type AgentEvent } from "@hearth/ai-loop";
import { idbJournalKv } from "@hearth/ai-loop/idb";
import { PracticeAdapter } from "@/agent/rehearsal/practice-adapter";
import type { HouseService } from "../house-service";

type Hear = (event: AgentEvent) => void;

/** The standalone worker offers only the bundled recording. */
export class WorkerPractice {
  private readonly listeners = new Set<Hear>();
  private readonly loop: TurnSupervisor;

  constructor(private readonly houses: HouseService) {
    this.loop = new TurnSupervisor({
      adapters: [new PracticeAdapter(true)],
      houseTools: houses.houseTools,
      journal: new Journal({ store: new KvJournalStore(idbJournalKv("hearth-practice-journal")) }),
      onEvent: (event) => {
        for (const hear of this.listeners) hear(event);
      },
    });
  }

  connect(hear: Hear): void {
    this.listeners.add(hear);
  }

  disconnect(hear: Hear): void {
    if (this.listeners.delete(hear) && !this.listeners.size) {
      for (const turn of this.loop.activeTurns()) this.houses.turns?.ended(turn.turnId, false, true);
      this.loop.stop();
    }
  }

  async command(input: unknown, hear: Hear): Promise<void> {
    if (!this.listeners.has(hear)) throw new Error("Practice is not connected.");
    const parsed = agentCommandSchema.safeParse(input);
    if (!parsed.success) throw new Error("Hearth could not read this practice request.");
    const command = parsed.data;
    switch (command.type) {
      case "models.list":
        hear({
          type: "host.ready", version: "practice", models: [],
          account: { installed: false, authenticated: false, authMethod: "none" },
          activeTurns: this.loop.activeTurns(),
        });
        return;
      case "journal.read": {
        const page = await this.loop.readJournal(command.threadId, { epoch: command.epoch, seq: command.afterSeq }, Math.max(1, Math.min(command.limit ?? 500, 500)));
        hear({ type: "journal.entries", requestId: command.requestId, threadId: command.threadId, ...page });
        return;
      }
      case "turn.start":
      case "thread.start":
      case "thread.resume":
      case "turn.steer":
      case "turn.interrupt":
      case "journal.forget":
        break;
      case "thread.rollback":
        for (const turnId of command.turnIds) this.loop.emit({ type: "turn.discarded", threadId: command.threadId, turnId, atMs: Date.now() });
        return;
      default:
        throw new Error("That action is not available in Practice.");
    }
    await this.loop.handle(command);
  }
}
