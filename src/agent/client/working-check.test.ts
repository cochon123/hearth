import { beforeEach, describe, expect, it } from "vitest";
import type { AgentEvent } from "@/agent/contracts";
import { noteWorkingCheck, useWorkingChecks } from "./working-check";

const checked = (turnId: string, errors: number, warnings: number, info?: number): AgentEvent => ({
  type: "item.completed",
  threadId: "th_1",
  turnId,
  atMs: 1,
  item: {
    type: "toolCall",
    id: `it_${turnId}_${errors}`,
    callId: `call_${turnId}_${errors}`,
    tool: "house_validate",
    args: {},
    status: "done",
    startedAtMs: 1,
    result: { ok: errors === 0, text: "Checked the plan", issues: { errors, warnings, sample: [], ...(info === undefined ? {} : { info }) } },
  },
});

const ended = (turnId: string, type: "turn.completed" | "turn.discarded"): AgentEvent =>
  type === "turn.completed"
    ? { type, threadId: "th_1", turnId, status: "interrupted", durationMs: 1 }
    : { type, threadId: "th_1", turnId, atMs: 1 };

describe("the AI's latest check of its working copy", () => {
  beforeEach(() => useWorkingChecks.setState({ byTurn: {} }));

  it("keeps the latest check a turn reported", () => {
    noteWorkingCheck(checked("t1", 27, 9));
    noteWorkingCheck(checked("t1", 10, 5, 2));
    expect(useWorkingChecks.getState().byTurn.t1).toMatchObject({ errors: 10, warnings: 5, info: 2 });
  });

  it("ignores a step that carries no check, and a step that failed", () => {
    noteWorkingCheck({ ...checked("t1", 3, 1), item: { ...(checked("t1", 3, 1) as Extract<AgentEvent, { type: "item.completed" }>).item, status: "failed" } } as AgentEvent);
    noteWorkingCheck({ type: "item.completed", threadId: "th_1", turnId: "t1", atMs: 1, item: { type: "agentMessage", id: "m", text: "Done" } });
    expect(useWorkingChecks.getState().byTurn).toEqual({});
  });

  it("forgets a turn's check the moment the turn completes, is stopped or is thrown away", () => {
    noteWorkingCheck(checked("t1", 10, 5));
    noteWorkingCheck(checked("t2", 1, 0));
    noteWorkingCheck(ended("t1", "turn.completed"));
    expect(Object.keys(useWorkingChecks.getState().byTurn)).toEqual(["t2"]);
    noteWorkingCheck(ended("t2", "turn.discarded"));
    expect(useWorkingChecks.getState().byTurn).toEqual({});
  });
});
