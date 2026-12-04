/**
 * The conversation list reads a saved conversation as the conversation itself does: in the journal's order. Older desktop versions saved a
 * pass's end before its start, and the list then showed the conversation as still at work ("Needs you") while it was idle.
 */
import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@/agent/contracts";
import { replayIndexEvents } from "./use-thread";

const TH = "th_list";
const at = (journalSeq: number, event: AgentEvent): unknown => ({ atMs: 1_795_750_690_000 + journalSeq, event: { ...event, journalEpoch: "e1", journalSeq } });

describe("the conversation list after an out-of-order save", () => {
  it("shows a finished pass as finished", () => {
    const rows = [
      at(1, { type: "thread.started", threadId: TH, providerThread: { provider: "codex", id: "cx" }, model: "m", effort: "medium" } as AgentEvent),
      at(3, { type: "turn.completed", threadId: TH, turnId: "tu_1", status: "completed", durationMs: 10 } as AgentEvent),
      at(2, { type: "turn.started", threadId: TH, turnId: "tu_1", providerTurn: { provider: "codex", id: "cx_1" }, atMs: 1_795_750_690_002 } as AgentEvent),
    ];
    const entry = replayIndexEvents(TH, rows, 1_795_750_690_000);
    expect(entry.lastStatus).not.toBe("inProgress");
  });
});
