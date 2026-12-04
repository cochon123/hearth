import type { HouseModel } from "../model/types";
import type { Command } from "./types";
import type { ReduceFn } from "./reducer";

const HISTORY_LIMIT = 100;
/** Drop oldest snapshots once past × element count exceeds this, keeping at least 4. */
export const HISTORY_ELEMENT_BUDGET = 24_000;

export interface HistoryState {
  past: HouseModel[];
  present: HouseModel;
  future: HouseModel[];
  /** Label of the command that produced `present` from `past[i]`. Same length as `past`. */
  pastLabels: string[];
  /** Label of the command that produced `future[i]` from the prior snapshot. Same length as `future`. */
  futureLabels: string[];
}

function commandLabel(command: Command): string {
  return command.type;
}

function commandsLabel(commands: readonly Command[], label?: string): string {
  if (label && label.trim()) return label.trim();
  if (commands.length === 0) return "Edit";
  if (commands.length === 1) return commandLabel(commands[0]!);
  const types = [...new Set(commands.map((c) => c.type))];
  if (types.length === 1) return `${types[0]} ×${commands.length}`;
  return `${commands.length} changes`;
}

export function createHistory(present: HouseModel): HistoryState {
  return { past: [], present, future: [], pastLabels: [], futureLabels: [] };
}

function pushPresent(
  history: HistoryState,
  next: HouseModel,
  label: string,
): HistoryState {
  if (next === history.present) return history;
  const { past, pastLabels } = trimPast(
    [...history.past, history.present],
    [...history.pastLabels, label],
    next,
  );
  return { past, present: next, future: [], pastLabels, futureLabels: [] };
}

export function trimPast(
  past: HouseModel[],
  pastLabels: string[],
  present: HouseModel,
): { past: HouseModel[]; pastLabels: string[] } {
  const nextPast = past.slice();
  const nextLabels = pastLabels.slice();
  while (nextPast.length > HISTORY_LIMIT) {
    nextPast.shift();
    nextLabels.shift();
  }
  const n = Object.keys(present.elements).length;
  while (nextPast.length > 4 && nextPast.length * n > HISTORY_ELEMENT_BUDGET) {
    nextPast.shift();
    nextLabels.shift();
  }
  return { past: nextPast, pastLabels: nextLabels };
}

export function applyCommand(
  history: HistoryState,
  command: Command,
  reduce: ReduceFn,
  label?: string,
): HistoryState {
  const next = reduce(history.present, command);
  return pushPresent(history, next, label ?? commandLabel(command));
}

export function applyCommands(
  history: HistoryState,
  commands: readonly Command[],
  reduce: ReduceFn,
  label?: string,
): HistoryState {
  if (commands.length === 0) return history;
  let next = history.present;
  let changed = false;
  for (const command of commands) {
    const after = reduce(next, command);
    if (after !== next) {
      next = after;
      changed = true;
    }
  }
  if (!changed) return history;
  return pushPresent(history, next, commandsLabel(commands, label));
}

export function undo(history: HistoryState): HistoryState {
  const previous = history.past[history.past.length - 1];
  if (!previous) return history;
  const label = history.pastLabels[history.pastLabels.length - 1] ?? "Edit";
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
    pastLabels: history.pastLabels.slice(0, -1),
    futureLabels: [label, ...history.futureLabels],
  };
}

export function redo(history: HistoryState): HistoryState {
  const next = history.future[0];
  if (!next) return history;
  const label = history.futureLabels[0] ?? "Edit";
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
    pastLabels: [...history.pastLabels, label],
    futureLabels: history.futureLabels.slice(1),
  };
}

export function canUndo(history: HistoryState): boolean {
  return history.past.length > 0;
}

export function canRedo(history: HistoryState): boolean {
  return history.future.length > 0;
}

export function undoLabel(history: HistoryState): string | undefined {
  return history.pastLabels[history.pastLabels.length - 1];
}

export function redoLabel(history: HistoryState): string | undefined {
  return history.futureLabels[0];
}

export function replacePresent(history: HistoryState, present: HouseModel): HistoryState {
  return { past: [], present, future: [], pastLabels: [], futureLabels: [] };
}
