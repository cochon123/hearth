/**
 * Show another line of the house for the moment of a picture (stage 5 of docs/rebuild/step4-switch.md): the AI's own pictures are taken of the branch its turn works on, and the person goes on
 * seeing the preview the rest of the time. Where no turn holds that line (history mode off, no turn open on this house) there is nothing to switch, and the picture is taken of what is drawn.
 */
import { useEditorStore } from "@/editor/store";
import type { ViewLine } from "@/editor/view-line";

let holds = 0;
let restoreTo: ViewLine = "main";

/**
 * Run `run` with `line` drawn: switch to it, wait for the view to settle on it (`settle`), run, and put back the line that was drawn before, also when `run` throws. Pictures overlap (a plan
 * and a 3D picture asked for at once): the line is put back when the last of them is done.
 */
export async function withViewLine<T>(line: Exclude<ViewLine, "main">, run: () => Promise<T>, settle?: () => Promise<void>): Promise<T> {
  const state = useEditorStore.getState();
  const lines = state.turnLines;
  const held = lines && lines.houseId === state.model.id ? (line === "branch" ? lines.branch : lines.preview) : null;
  if (!held) return run();
  if (holds === 0) restoreTo = state.viewLine;
  holds += 1;
  try {
    useEditorStore.getState().setViewLine(line);
    if (settle) await settle();
    return await run();
  } finally {
    holds -= 1;
    if (holds === 0) {
      // (a turn that ended meanwhile has already put the main line back, and there is nothing to restore)
      const now = useEditorStore.getState();
      if (now.turnLines && now.viewLine === line) now.setViewLine(restoreTo);
    }
  }
}
