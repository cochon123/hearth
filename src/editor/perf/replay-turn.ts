import { ScreenExecutor } from "@/agent/executor/screen-executor";
import { TurnRunner } from "@/service/turns";
import { scheduleAgentDraw } from "../agent-draw";
import { useEditorStore } from "../store";

/** A disposable service host for the browser performance replay. */
export function replayTurn(turn: string, label: string) {
  const state = useEditorStore.getState;
  const main = state().live;
  if (!main) throw new Error("Open a house before running the replay.");
  const house = main.model.id;
  const screen = new ScreenExecutor({});
  let ready!: () => void;
  const checked = new Promise<void>((resolve) => { ready = resolve; });
  const runner = new TurnRunner({
    load: async () => main,
    main: () => main,
    land: (_id, next) => {
      state().loadModel(next.model, next);
      return { tip: next.history.entries.at(-1)?.digest ?? next.history.base, seq: next.history.entries.length };
    },
    tell: (_id, event) => {
      if (event.type === "turn.opened") state().adoptServedTurn({ ...event, log: [], stop: null });
      if (event.type === "turn.step") {
        const changed = state().applyServedStep(turn, event.step, event.steps);
        scheduleAgentDraw(changed.addedIds, changed.changedIds);
      }
      if (event.type === "turn.ready" || event.type === "turn.ended") ready();
    },
    ask: ({ tool, args }, signal) => screen.run(tool, args, turn, signal),
    attended: () => true,
    store: null,
  });
  return {
    begin: async () => {
      const opened = await runner.begin(turn, house, label);
      if (!opened.ok) throw new Error(opened.message);
    },
    run: (tool: string, args: unknown) => runner.run(turn, tool, args, house),
    finish: async (keep: boolean) => {
      if (!keep) {
        runner.discard(turn);
        state().finishServedTurn(turn, "discarded");
        return;
      }
      runner.ended(turn, true);
      await checked;
      const result = await runner.merge(turn);
      if (!result.ok) throw new Error("Could not finish the design replay.");
      state().finishServedTurn(turn, "merged", { seqs: result.seqs });
    },
  };
}
