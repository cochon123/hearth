/**
 * The line of the house the canvases draw (stage 5, PR 2): the main line, the preview of an AI turn working on a branch of it, or the branch itself for the moment of a picture. One selector for
 * what is drawn; the person's selection and hover are only ever of what is on the main line.
 */
import "@/editor/studio-ready.fixtures";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import { currentShownLive, subscribeShownLive, useEditorStore } from "./store";
import { loadLiveParts, type Live } from "./live-session";
import { usePaintedModel, useSettledModel } from "./painted-model";
import { editableIds, otherLineShown, shownLiveOf, viewModelOf } from "./view-line";
import { withViewLine } from "./view-capture";

const state = () => useEditorStore.getState();

/** A house on the history, and two more lines of it: one with the name changed (the preview), one with it changed again (the branch). */
function lines(id: string): { main: Live; preview: Live; branch: Live } {
  state().loadModel({ ...createEmptyHouse(), id, name: "Main" } as HouseModel);
  const main = state().live!;
  state().dispatch({ type: "house.setName", payload: { name: "Preview" } }, "Preview");
  const preview = state().live!;
  state().dispatch({ type: "house.setName", payload: { name: "Branch" } }, "Branch");
  const branch = state().live!;
  // the main line is the one the person has: the first
  useEditorStore.setState({ live: main, model: main.model });
  return { main, preview, branch };
}

beforeAll(async () => {
  await loadLiveParts();
});
beforeEach(() => {
  useEditorStore.setState({ turnLines: null, viewLine: "main" });
});
afterEach(() => {
  cleanup();
  useEditorStore.setState({ turnLines: null, viewLine: "main" });
});

describe("the line the canvases draw", () => {
  it("is the main line, the very same house object, where no turn holds a line", () => {
    const { main } = lines("view-main");
    expect(state().live).toBe(main);
    expect(viewModelOf(state())).toBe(state().model);
    expect(shownLiveOf(state())).toBe(main);
    expect(otherLineShown(state())).toBe(false);
    // asking for another line where there is none is the main line
    state().setViewLine("preview");
    expect(viewModelOf(state())).toBe(state().model);
    state().setViewLine("branch");
    expect(viewModelOf(state())).toBe(state().model);
  });

  it("is the preview while a turn holds one and the view is on it, the branch for a picture, and the main line again when the turn lets go", () => {
    const { main, preview, branch } = lines("view-preview");
    state().setTurnLines({ houseId: "view-preview", preview, branch });
    state().setViewLine("preview");
    expect(viewModelOf(state())).toBe(preview.model);
    expect(viewModelOf(state()).name).toBe("Preview");
    // the person's own line has not moved
    expect(state().model.name).toBe("Main");
    expect(state().live).toBe(main);
    state().setViewLine("branch");
    expect(viewModelOf(state()).name).toBe("Branch");
    state().setViewLine("main");
    expect(viewModelOf(state())).toBe(state().model);
    // a turn that lets go puts the main line back by itself
    state().setViewLine("preview");
    state().setTurnLines(null);
    expect(state().viewLine).toBe("main");
    expect(viewModelOf(state())).toBe(state().model);
  });

  it("is never the line of another house: a turn's lines are for the house it works on", () => {
    const { preview, branch } = lines("view-other-house");
    state().setTurnLines({ houseId: "some-other-house", preview, branch });
    state().setViewLine("preview");
    expect(viewModelOf(state())).toBe(state().model);
  });
});

describe("the canvases follow it", () => {
  it("the painted model is the shown line: the person sees the preview, a picture is taken of the branch, and the main line comes back", () => {
    const { preview, branch } = lines("view-painted");
    const painted = renderHook(() => usePaintedModel());
    const settled = renderHook(() => useSettledModel());
    expect(painted.result.current).toBe(state().model);
    act(() => {
      state().setTurnLines({ houseId: "view-painted", preview, branch });
      state().setViewLine("preview");
    });
    expect(painted.result.current.name).toBe("Preview");
    expect(settled.result.current.name).toBe("Preview");
    act(() => state().setViewLine("branch"));
    expect(painted.result.current.name).toBe("Branch");
    act(() => state().setTurnLines(null));
    expect(painted.result.current).toBe(state().model);
    expect(painted.result.current.name).toBe("Main");
  });

  it("the history the compiler reads is the shown line's, and says so when it changes", () => {
    const { main, preview, branch } = lines("view-compiled");
    const seen: (Live | null)[] = [];
    const stop = subscribeShownLive((l) => seen.push(l));
    expect(currentShownLive()).toBe(main);
    act(() => {
      state().setTurnLines({ houseId: "view-compiled", preview, branch });
      state().setViewLine("preview");
    });
    expect(currentShownLive()).toBe(preview);
    act(() => state().setViewLine("main"));
    stop();
    expect(seen).toEqual([preview, main]);
  });
});

describe("what is only on the shown line cannot be chosen", () => {
  /** A preview that holds a wall the main line does not. */
  function withExtraWall() {
    const { main, branch } = lines("view-select");
    const level = main.model.levels[0]!.id;
    state().dispatch({ type: "architecture.addWall", payload: { id: "only-on-branch", levelId: level, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 } } }, "Wall");
    const preview = state().live!;
    useEditorStore.setState({ live: main, model: main.model });
    state().setTurnLines({ houseId: "view-select", preview, branch });
    return { main, preview, level };
  }

  it("selection and hover take only ids of the main line while another line is drawn", () => {
    const { main, preview, level } = withExtraWall();
    expect(Object.keys(preview.model.elements)).toContain("only-on-branch");
    expect(Object.keys(main.model.elements)).not.toContain("only-on-branch");
    // main line drawn: nothing is held back (whatever is chosen is chosen)
    expect(editableIds(state(), ["only-on-branch", level])).toEqual(["only-on-branch", level]);
    state().setViewLine("preview");
    expect(editableIds(state(), ["only-on-branch", level])).toEqual([level]);
    state().select(["only-on-branch"]);
    expect(state().selection).toEqual([]);
    state().select(["only-on-branch", level]);
    expect(state().selection).toEqual([level]);
    // additive keeps the rule
    state().select(["only-on-branch"], { additive: true });
    expect(state().selection).toEqual([level]);
    state().setHover("only-on-branch");
    expect(state().hoverId).toBeNull();
    state().setHover(level);
    expect(state().hoverId).toBe(level);
  });
});

describe("a picture of the branch", () => {
  it("switches to the branch for the moment of the picture and puts back what was drawn, also when the picture fails", async () => {
    const { preview, branch } = lines("view-capture");
    state().setTurnLines({ houseId: "view-capture", preview, branch });
    state().setViewLine("preview");
    let during = "";
    await withViewLine("branch", async () => {
      during = viewModelOf(state()).name;
    });
    expect(during).toBe("Branch");
    expect(state().viewLine).toBe("preview");
    await expect(withViewLine("branch", async () => { throw new Error("no picture"); })).rejects.toThrow("no picture");
    expect(state().viewLine).toBe("preview");
  });

  it("two pictures at once: the line is put back when the last is done", async () => {
    const { preview, branch } = lines("view-capture-2");
    state().setTurnLines({ houseId: "view-capture-2", preview, branch });
    state().setViewLine("preview");
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const first = withViewLine("branch", () => slow);
    await Promise.resolve();
    expect(state().viewLine).toBe("branch");
    await withViewLine("branch", async () => undefined);
    expect(state().viewLine).toBe("branch");
    release();
    await first;
    expect(state().viewLine).toBe("preview");
  });

  it("takes the picture of what is drawn where no turn holds a branch (history mode off, no turn)", async () => {
    lines("view-capture-none");
    let ran = false;
    await withViewLine("branch", async () => {
      ran = true;
    });
    expect(ran).toBe(true);
    expect(state().viewLine).toBe("main");
  });
});
