import { showPreview } from "@/editor/turn-preview.fixtures";
import "@/editor/studio-ready.fixtures";
import { beforeEach, describe, expect, it } from "vitest";
import { pruneAgentHighlights, useEditorStore } from "./store";
import { isRoom } from "@/core/model/guards";
import { buildSampleHouse } from "@/systems/sample";



describe("editor store agent turns", () => {
  beforeEach(() => {
    useEditorStore.getState().loadModel(buildSampleHouse());
  });

  it("drops a reverted turn so Bring it back is no longer possible", () => {
    const store = useEditorStore.getState();
    showPreview("tu_commit", "Add a bedroom");
    store.finishServedTurn("tu_commit", "merged", { seqs: [1] });
    store.showTurnRevert("tu_commit", true);
    expect(useEditorStore.getState().agentTurns.tu_commit?.reverted).toBe(true);
    useEditorStore.getState().commitRevertedTurns(["tu_commit"]);
    expect(useEditorStore.getState().agentTurns.tu_commit).toBeUndefined();
  });


  it("expires added highlights", () => {
    const now = 1_000_000;
    const kept = pruneAgentHighlights(
      [
        { id: "a", kind: "added", atMs: now - 2000 },
        { id: "b", kind: "attention", atMs: now - 2000 },
        { id: "c", kind: "pulse", atMs: now - 100 },
      ],
      now,
    );
    expect(kept.map((h) => h.id)).toEqual(["b", "c"]);
  });

  it("marks the viewport dirty so auto-fit cannot clobber agent focus", () => {
    const store = useEditorStore.getState();
    store.setViewport({ panX: 0, panY: 0, scale: 0.02 }, { dirty: false });
    store.requestAgentFocus({ ids: ["gf_room_kitchen"] });
    expect(useEditorStore.getState().viewportDirty).toBe(true);
    expect(useEditorStore.getState().agentFocus?.ids).toEqual(["gf_room_kitchen"]);
  });

  it("shows the storey that holds what it frames", () => {
    const store = useEditorStore.getState();
    const other = store.model.levels.find((level) => level.id !== store.activeLevelId)!;
    const there = Object.values(store.model.elements).find((el) => el.levelId === other.id && isRoom(el))!;
    const here = Object.values(store.model.elements).find((el) => el.levelId === store.activeLevelId && isRoom(el))!;
    const start = store.activeLevelId;
    store.requestAgentFocus({ ids: [here.id, there.id] });
    expect(useEditorStore.getState().activeLevelId).toBe(start);
    store.select([there.id]);
    store.requestAgentFocus({ ids: [there.id] });
    expect(useEditorStore.getState().activeLevelId).toBe(other.id);
    // Moving storeys for a focus keeps what the person picked.
    expect(useEditorStore.getState().selection).toEqual([there.id]);
  });

  it("leaves the build sheet for the previous system when the view changes", () => {
    const store = useEditorStore.getState();
    store.setSystem("plumbing");
    store.setSystem("build-sheet");
    expect(useEditorStore.getState().activeSystemId).toBe("build-sheet");
    store.setViewMode("three");
    expect(useEditorStore.getState().viewMode).toBe("three");
    expect(useEditorStore.getState().activeSystemId).toBe("plumbing");
  });

  it("highlights items while a turn is open", () => {
    const store = useEditorStore.getState();
    showPreview("tu_hl", "Highlight");
    store.addAgentHighlights(["gf_room_kitchen"], "added");
    expect(useEditorStore.getState().agentHighlights.some((h) => h.id === "gf_room_kitchen")).toBe(
      true,
    );
    store.finishServedTurn("tu_hl", "discarded");
  });

  it("keeps a select mark only while that piece stays selected", () => {
    const store = useEditorStore.getState();
    store.clearAgentHighlights();
    store.select(["gf_room_kitchen"]);
    store.addAgentHighlights(["gf_room_kitchen"], "select");
    store.addAgentHighlights(["gf_room_living"], "attention");
    useEditorStore.getState().select(["gf_room_living"]);
    expect(useEditorStore.getState().agentHighlights.map((h) => `${h.id}:${h.kind}`)).toEqual([
      "gf_room_living:attention",
    ]);
  });
});
