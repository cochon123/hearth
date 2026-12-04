"use client";

import type { ToolResult } from "@/agent/contracts";
import { describeArgsError, emptyIdArgument, resolveNamedIds } from "@/agent/tools/schema";
import { resolveTool } from "@/agent/tools/registry";
import { isServedTool } from "@/agent/tools/served";
import type { ToolContext } from "@/agent/tools/types";
import { houseUnits } from "@/core/model/settings";
import { useEditorStore } from "@/editor/store";
import { isSendOutPayload } from "@/core/bim/presentation";
import { downloadText } from "@/export";
import { viewFollowsAgent } from "@/editor/view-hold";
import { captureActivePicture, capturePlanPicture, captureThreePicture } from "@/editor/capture/screenshots";
import { withViewLine } from "@/editor/view-capture";
import { viewModelOf } from "@/editor/view-line";
import { captureExploreView, whenExploreShows } from "@/explore/store";
import { remoteSendHouse } from "@/delivery/send";
import type { HouseModel } from "@/core/model/types";
import type { ThreeCameraPose, ViewScreenshot } from "@/agent/tools/capture";

const PLAN_SETTLE_MS = 500;
const THREE_SETTLE_MS = 900;

/** A walkthrough frame as a chat picture. The walkthrough capture is already scaled. */
async function captureWalkthroughPicture(): Promise<ViewScreenshot | null> {
  const image = await captureExploreView();
  if (!image?.startsWith("data:image/")) return null;
  return {
    kind: "screenshot",
    image,
    mime: "image/jpeg",
    name: "Walkthrough picture",
    view: "explore",
    // The walkthrough capture is already scaled; it does not report pixel size.
    width: 1024,
    height: 1024,
    label: "Walkthrough picture",
  };
}

interface ScreenExecutorOptions {
  reviewVisual?: (model: HouseModel, systemId: string) => Promise<ToolResult>;
}

/** Wait for a view to settle on what it draws. */
const settleFor = (view: string): Promise<void> => typeof window === "undefined"
  ? Promise.resolve()
  : new Promise((resolve) => {
    window.setTimeout(resolve, view === "three" ? THREE_SETTLE_MS : PLAN_SETTLE_MS);
  });

/** Said when an action was given up on before it was done. */
export const GIVEN_UP_ON_SCREEN = "That was given up before it was done. Nothing was changed.";
/** Said for a picture of a house that is not the one on screen. */
export const HIDDEN_HOUSE_NO_PICTURE = "That house isn't on screen, so no picture was taken.";

export class ScreenExecutor {
  constructor(private readonly opts: ScreenExecutorOptions) {}

  /**
   * `signal`: whoever asked gave up on this action (the service told the window to stop: the time ran out, or the AI was told it was not done). From then on a camera move, a picture, a walkthrough step or a
   * download does not happen, and nothing is shown: an action that has been called "Nothing was changed" must not change what the person sees.
   */
  private context(turnId: string, signal?: AbortSignal): ToolContext {
    const store = () => useEditorStore.getState();
    const branch = store().turnBranches[turnId];
    if (!branch) throw new Error("This screen does not have this design pass yet.");
    const ownerModelId = branch.houseId;
    const isOpen = () => store().model.id === ownerModelId;
    const currentModel = () => store().turnBranches[turnId]?.turn.branch.model ?? branch.turn.branch.model;
    const assertTurnOpen = () => {
      if (signal?.aborted) throw new Error(GIVEN_UP_ON_SCREEN);
      if (!store().agentTurns[turnId]?.open) {
        throw new Error("This design pass has stopped.");
      }
    };
    /** View changes only make sense on the house on screen. */
    const onScreen = (run: () => void) => {
      assertTurnOpen();
      if (isOpen()) run();
    };
    /** Moving the view waits while the person is looking around themselves. */
    const viewHeld = () => isOpen() && !viewFollowsAgent();
    const moveView = (run: () => void) => onScreen(() => {
      if (!viewHeld()) run();
    });
    return {
      getModel: currentModel,
      activeLevelId: () => store().activeLevelId,
      activeSystemId: () => store().activeSystemId,
      selection: () => isOpen() ? store().selection : [],
      apply: () => { throw new Error("This screen cannot change the house for this request."); },
      validate: () => [],
      quantities: () => [],
      select: (ids) => onScreen(() => {
        store().select(ids);
        store().addAgentHighlights(ids, "select");
      }),
      // Pictures come from the screen, so a hidden house cannot be pictured.
      supportsCapture: () => typeof document !== "undefined" && isOpen(),
      captureRefusal: () => (typeof document !== "undefined" && !isOpen() ? HIDDEN_HOUSE_NO_PICTURE : null),
      captureView: async (view): Promise<ViewScreenshot | null> => {
        assertTurnOpen();
        if (typeof document === "undefined" || !isOpen()) return null;
        // The AI's pictures are of the branch its turn works on (the person keeps seeing the preview; `view-capture.ts`).
        const settle = () => settleFor(view === "explore" ? "three" : view === "active" ? store().viewMode : view);
        // The walkthrough builds its geometry a moment after the line changes: the picture waits for the revision it is of.
        if (view === "explore") {
          const picture = await withViewLine("branch", () => captureWalkthroughPicture(), () => whenExploreShows(viewModelOf(store())));
          return isOpen() ? picture : null;
        }
        const picture = await withViewLine("branch", () => view === "plan"
          ? capturePlanPicture()
          : view === "three"
            ? captureThreePicture()
            : captureActivePicture(), settle);
        return store().model.id === ownerModelId ? picture : null;
      },
      reviewVisual: async (systemId) => {
        assertTurnOpen();
        if (!this.opts.reviewVisual) return { ok: false, text: "The picture review is unavailable here." };
        // Rendered from the model, not the screen: works for a hidden house too.
        const model = currentModel();
        const result = await this.opts.reviewVisual(model, systemId);
        return currentModel().id === model.id ? result : { ok: false, text: "The house changed during its picture review." };
      },
      placeThreeCamera: (pose: ThreeCameraPose) => moveView(() => store().requestThreeCamera(pose)),
      highlight: (ids, kind) => onScreen(() => store().addAgentHighlights(ids, kind)),
      focus: (target) => moveView(() => store().requestAgentFocus(Array.isArray(target) ? { ids: target } : target)),
      setLevel: (id) => moveView(() => store().setLevel(id)),
      setView: (v) => moveView(() => store().setViewMode(v)),
      setSystem: (id) => moveView(() => store().setSystem(id)),
      setShowAllLevels: (value) => moveView(() => store().setShowAllLevels(value)),
      viewHeld,
      activeView: () => store().viewMode,
      settleView: (view) => settleFor(view),
      drawsStepByStep: () => store().drawing,
      nextFrame: () => typeof requestAnimationFrame === "function"
        ? new Promise((resolve) => requestAnimationFrame(() => resolve()))
        : Promise.resolve(),
      sendOut: (platform) => {
        assertTurnOpen();
        if (!isOpen()) throw new Error("Open this house before sending it.");
        return remoteSendHouse(currentModel(), platform);
      },
      units: () => houseUnits(currentModel().settings),
    };
  }

  async run(tool: string, args: unknown, turnId: string, signal?: AbortSignal): Promise<ToolResult> {
    if (signal?.aborted) return { ok: false, text: GIVEN_UP_ON_SCREEN };
    if ((!tool.startsWith("editor_") && !tool.startsWith("explore_") && tool !== "house_send_out") || isServedTool(tool)) {
      return { ok: false, text: "That action is not available on this screen." };
    }
    const state = useEditorStore.getState();
    if (tool.startsWith("explore_") && state.turnBranches[turnId]?.houseId !== state.model.id) {
      return { ok: false, text: "Open this house to use its walkthrough." };
    }
    const def = resolveTool(undefined, tool);
    if (!def) return { ok: false, text: "That action is not available on this screen." };
    const emptyId = emptyIdArgument(args);
    if (emptyId) return { ok: false, text: emptyId };
    const context = this.context(turnId, signal);
    const named = resolveNamedIds(context.getModel(), args);
    const parsed = def.schema.safeParse(named ?? {});
    if (!parsed.success) {
      return { ok: false, text: describeArgsError(parsed.error) };
    }
    const result = await def.run(context, parsed.data);
    // (given up while it ran: it shows and downloads nothing, and what it says is that nothing was done)
    if (signal?.aborted) return { ok: false, text: GIVEN_UP_ON_SCREEN };
    if (!useEditorStore.getState().agentTurns[turnId]?.open) {
      throw new Error("This design pass has stopped.");
    }
    if (isSendOutPayload(result.data) && typeof document !== "undefined") {
      downloadText(result.data.filename, result.data.body, result.data.mime);
    }
    return result;
  }
}
