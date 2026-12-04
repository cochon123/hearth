/** Feed the editor the same branch data that a service sends to a watching window. */
import "@/editor/studio-ready.fixtures";
import { applyTurn } from "@hearth/model/turn";
import type { Command } from "@/core/commands/types";
import { createReduce } from "@/core/commands/reducer";
import { mergeCommandHandlers } from "@/core/registry";
import { ENGINE_SYSTEMS } from "@/systems/analysis-registry";
import { useEditorStore } from "./store";

const reduce = createReduce(mergeCommandHandlers(ENGINE_SYSTEMS));

export function showPreview(turn: string, label: string, id = useEditorStore.getState().model.id): boolean {
  const live = useEditorStore.getState().live!;
  return useEditorStore.getState().adoptServedTurn({
    turn, id, label, baseSeq: live.history.entries.length,
    baseRevision: live.history.entries.at(-1)?.digest ?? live.history.base,
    log: [], stop: null,
  });
}

export function showPreviewStep(turnId: string, commands: Command[]) {
  const turn = useEditorStore.getState().turnBranches[turnId]!.turn;
  const made = applyTurn(turn, commands, reduce, { origin: "agent", label: "Design change" }).turn;
  return useEditorStore.getState().applyServedStep(turnId, made.log.at(-1)!, made.log.length);
}
