import { create } from "zustand";
import type { AgentEvent, TurnId } from "@/agent/contracts";

/**
 * The AI's latest check of its own working copy, as a turn's events report it (what the activity list says: "Checked the plan · 10 need a fix · 5 worth a look"). It is the work in progress, never the
 * house's own check: it is kept only while the turn is open, and dropped the moment the turn completes, is stopped, fails or is thrown away.
 */
export interface WorkingCheck {
  turnId: TurnId;
  errors: number;
  warnings: number;
  info: number;
  /** Counts the checks taken, so the latest of several turns can be told. */
  order: number;
}

interface WorkingChecks {
  byTurn: Record<TurnId, WorkingCheck>;
}

let counter = 0;

export const useWorkingChecks = create<WorkingChecks>(() => ({ byTurn: {} }));

/** Reads one event of a thread: a finished step that carries a check is noted, the end of a turn forgets it. */
export function noteWorkingCheck(event: AgentEvent): void {
  if (event.type === "turn.completed" || event.type === "turn.discarded") {
    const { byTurn } = useWorkingChecks.getState();
    if (!(event.turnId in byTurn)) return;
    const rest = { ...byTurn };
    delete rest[event.turnId];
    useWorkingChecks.setState({ byTurn: rest });
    return;
  }
  if (event.type !== "item.completed" || event.item.type !== "toolCall" || event.item.status !== "done") return;
  const issues = event.item.result?.issues;
  if (!issues) return;
  const next: WorkingCheck = { turnId: event.turnId, errors: issues.errors, warnings: issues.warnings, info: issues.info ?? 0, order: (counter += 1) };
  useWorkingChecks.setState((state) => ({ byTurn: { ...state.byTurn, [event.turnId]: next } }));
}
