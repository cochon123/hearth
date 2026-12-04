import { showPreview } from "@/editor/turn-preview.fixtures";
/**
 * The AI's own pictures are of the branch its turn works on (stage 5, PR 2): the executor takes a picture of the plan or the 3D view with the branch drawn, and the view goes back to the preview.
 */
import "@/editor/studio-ready.fixtures";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import { loadLiveParts } from "@/editor/live-session";
import { houseSync, useEditorStore } from "@/editor/store";
import { viewModelOf } from "@/editor/view-line";

const drawn: { view: string; name: string }[] = [];
const picture = { dataUrl: "data:image/png;base64,AA==", width: 1, height: 1, view: "plan" as const };
vi.mock("@/editor/capture/screenshots", () => {
  const take = (view: string) => async () => {
    const s = (await import("@/editor/store")).useEditorStore.getState();
    const { viewModelOf: shown } = await import("@/editor/view-line");
    drawn.push({ view, name: shown(s).name });
    return { ...picture, view };
  };
  return { capturePlanPicture: take("plan"), captureThreePicture: take("three"), captureActivePicture: take("active") };
});

const { ScreenExecutor } = await import("./screen-executor");

beforeAll(async () => {
  await loadLiveParts();
});
afterEach(() => {
  useEditorStore.setState({ turnLines: null, viewLine: "main", agentTurns: {}, turnBranches: {} });
  drawn.length = 0;
});

describe("the AI's pictures", () => {
  it("are taken with the branch drawn, and the person's preview is back after", async () => {
    const state = () => useEditorStore.getState();
    state().loadModel({ ...createEmptyHouse(), id: "capture-branch", name: "Main" } as HouseModel);
    const main = state().live!;
    state().dispatch({ type: "house.setName", payload: { name: "Preview" } }, "Preview");
    const preview = state().live!;
    state().dispatch({ type: "house.setName", payload: { name: "Branch" } }, "Branch");
    const branch = state().live!;
    // (the lines are set directly, as the turn's branch will be: the house service is not told of a main line that was set back)
    await houseSync.flushAll();
    houseSync.untrack("capture-branch");
    useEditorStore.setState({ live: main, model: main.model });
    showPreview("take-picture", "Take a picture");
    state().setTurnLines({ houseId: "capture-branch", preview, branch });
    state().setViewLine("preview");
    const screen = new ScreenExecutor({});
    await screen.run("editor_capture_plan", {}, "take-picture");
    await screen.run("editor_capture_three", {}, "take-picture");
    expect(drawn).toEqual([{ view: "plan", name: "Branch" }, { view: "three", name: "Branch" }]);
    expect(state().viewLine).toBe("preview");
    expect(viewModelOf(state()).name).toBe("Preview");
  });

  it("refuses to take a turn picture without the branch", async () => {
    const state = () => useEditorStore.getState();
    state().loadModel({ ...createEmptyHouse(), id: "capture-main", name: "Main" } as HouseModel);
    const screen = new ScreenExecutor({});
    await expect(screen.run("editor_capture_plan", {}, "missing")).rejects.toThrow("does not have this design pass");
    expect(drawn).toEqual([]);
  });
});
