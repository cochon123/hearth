/**
 * Which line of the house the canvases draw and a picture is taken of (stage 5 of docs/rebuild/step4-switch.md, PR 2).
 *
 * The person edits the main line (`state.model`, `state.live`): it is what is saved, what undo acts on, what a click selects. While an AI turn works on a branch of it, the screen can draw another
 * line over it, so the person still watches the house change:
 *
 *  - `main`: the main line. Always, where there is no turn (history mode off, or no turn open on this house).
 *  - `preview`: the house as it would be if the turn merged now: the turn's work replayed on the main line as it is, or, where that cannot be done (the person changed what the turn touched), the turn's
 *    own line. This is what the person sees while the AI works, and it stays until the turn merges or is thrown away.
 *  - `branch`: the turn's own line, as the AI sees it. Only for the moment of a picture the AI takes (`withViewLine`), so that the picture is of the branch.
 *
 * `viewModelOf` / `shownLiveOf` are the one way a canvas asks what to draw; nothing reads `state.model` to draw. What is only on the shown line cannot be selected, hovered or moved
 * (`editableIds`): the person's edits are to the main line, and an element that is not on it cannot be edited there.
 *
 * Pure: no store import, so that the store itself can use it.
 */
import type { HouseModel } from "@/core/model/types";
import type { Live } from "@/editor/live-session";

export type ViewLine = "main" | "preview" | "branch";

/** The lines a turn holds for the house it works on: set by the turn when it starts and as it works, null when it merges or is thrown away. */
export interface TurnLines {
  houseId: string;
  /** The house as the turn would leave it: what the person sees while it works. */
  preview: Live | null;
  /** The turn's own line, from the head it began from: what the AI's pictures are taken of. */
  branch: Live | null;
}

interface ViewState {
  model: HouseModel;
  live: Live | null;
  viewLine: ViewLine;
  turnLines: TurnLines | null;
}

/** The line to draw, as a history: null where the main line is drawn and there is none (history mode off). */
export function shownLiveOf(s: ViewState): Live | null {
  const lines = s.turnLines;
  if (s.viewLine === "main" || !lines || lines.houseId !== s.model.id) return s.live;
  const shown = s.viewLine === "branch" ? lines.branch : lines.preview;
  return shown ?? s.live;
}

/** The house to draw: today's shape of the shown line. The main line's own `model` where nothing else is shown (the same object, so nothing re-renders for the sake of this). */
export function viewModelOf(s: ViewState): HouseModel {
  const live = shownLiveOf(s);
  return live && live !== s.live ? live.model : s.model;
}

/** Is a line other than the main line drawn now? */
export const otherLineShown = (s: ViewState): boolean => viewModelOf(s) !== s.model;

/** The ids that exist on the main line, out of these: the only ones the person can select, hover or move while another line is drawn. All of them where the main line is drawn. */
export function editableIds(s: ViewState, ids: readonly string[]): string[] {
  if (!otherLineShown(s)) return [...ids];
  return ids.filter((id) => Boolean(s.model.elements[id]) || s.model.levels.some((l) => l.id === id));
}
