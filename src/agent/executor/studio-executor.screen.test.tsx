import { showPreview } from "@/editor/turn-preview.fixtures";
/**
 * What the studio's own executor does when the house service asks a window for the screen (2b-3c, and the review of it): a picture of a house that is not on screen says so in plain words and at once, and an
 * action that was given up on changes nothing the person can see.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import { loadLiveParts } from "@/editor/live-session";
import { useEditorStore } from "@/editor/store";

let pictures = 0;
vi.mock("@/editor/capture/screenshots", () => {
  const take = (view: string) => async () => {
    pictures += 1;
    return { dataUrl: "data:image/png;base64,AA==", width: 1, height: 1, view };
  };
  return { capturePlanPicture: take("plan"), captureThreePicture: take("three"), captureActivePicture: take("active") };
});

const { ScreenExecutor, GIVEN_UP_ON_SCREEN, HIDDEN_HOUSE_NO_PICTURE } = await import("./screen-executor");

const state = () => useEditorStore.getState();
const house = (id: string) => ({ ...createEmptyHouse(), id, name: id }) as HouseModel;

beforeAll(async () => {
  await loadLiveParts();
});
afterEach(() => {
  pictures = 0;
  useEditorStore.setState({ agentTurns: {}, turnBranches: {}, turnLines: null, viewLine: "main" });
});

describe("a picture of a house that is not on screen", () => {
  it("says so in plain words, and at once: no picture is taken, and nothing waits", async () => {
    state().loadModel(house("screen-a"));
    showPreview("tu_hidden", "Look at it", "screen-a");
    // the person goes to another house while the pass works on the first
    state().loadModel(house("screen-b"));
    expect(state().model.id).toBe("screen-b");
    const executor = new ScreenExecutor({});
    const started = Date.now();
    const plan = await executor.run("editor_capture_plan", {}, "tu_hidden");
    const three = await executor.run("editor_capture_three", {}, "tu_hidden");
    expect(plan).toEqual({ ok: false, text: HIDDEN_HOUSE_NO_PICTURE });
    expect(three).toEqual({ ok: false, text: HIDDEN_HOUSE_NO_PICTURE });
    expect(Date.now() - started).toBeLessThan(1500);
    expect(pictures).toBe(0);
    // (no word a person would not say: nothing about studios, or trying again)
    expect(HIDDEN_HOUSE_NO_PICTURE).toBe("That house isn't on screen, so no picture was taken.");
  });
});

describe("an action that was given up on", () => {
  it("is not done: a camera move, a picture and a download do nothing the person can see", async () => {
    state().loadModel(house("screen-c"));
    showPreview("tu_given_up", "Look at it", "screen-c");
    const gaveUp = new AbortController();
    const executor = new ScreenExecutor({});
    const view = state().viewMode;
    gaveUp.abort();
    // the whole action, given up before it began
    expect(await executor.run("editor_set_view", { view: view === "plan" ? "three" : "plan" }, "tu_given_up", gaveUp.signal)).toEqual({ ok: false, text: GIVEN_UP_ON_SCREEN });
    expect(await executor.run("editor_capture_plan", {}, "tu_given_up", gaveUp.signal)).toEqual({ ok: false, text: GIVEN_UP_ON_SCREEN });
    expect(await executor.run("house_send_out", { platform: "freecad" }, "tu_given_up", gaveUp.signal)).toEqual({ ok: false, text: GIVEN_UP_ON_SCREEN });
    expect(state().viewMode).toBe(view);
    expect(pictures).toBe(0);
  });

  it("is done as before when nobody gave up on it", async () => {
    state().loadModel(house("screen-d"));
    showPreview("tu_fine", "Look at it", "screen-d");
    const executor = new ScreenExecutor({});
    const live = new AbortController();
    const picture = await executor.run("editor_capture_plan", {}, "tu_fine", live.signal);
    expect(picture.ok).toBe(true);
    expect(pictures).toBe(1);
  });
});
