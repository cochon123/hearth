import "@/editor/studio-ready.fixtures";
import { beforeEach, describe, expect, it } from "vitest";
import { useEditorStore } from "@/editor/store";
import { buildSampleHouse } from "@/systems/sample";
import type { ExploreHit } from "./contracts";
import { pickInWalkthrough } from "./pick";
import { useExploreStore } from "./store";

const hit = (elementId: string): ExploreHit => ({ elementId, point: [0, 1, 0], normal: [1, 0, 0], distanceM: 2, surface: "right" });

describe("pickInWalkthrough", () => {
  beforeEach(() => {
    useEditorStore.getState().loadModel(buildSampleHouse());
    useEditorStore.getState().clearAgentHighlights();
    useExploreStore.getState().resetVisit();
  });

  it("lights only the newest choice", () => {
    useEditorStore.getState().select(["gf_ext_n"]);
    useEditorStore.getState().addAgentHighlights(["gf_ext_n"], "select");
    useEditorStore.getState().addAgentHighlights(["gf_ext_e"], "attention");
    pickInWalkthrough(hit("gf_ext_w"));
    expect(useExploreStore.getState().picked?.elementId).toBe("gf_ext_w");
    expect(useEditorStore.getState().selection).toEqual(["gf_ext_w"]);
    expect(useEditorStore.getState().agentHighlights).toEqual([]);
  });

  it("closing the card lets go of the selection too", () => {
    pickInWalkthrough(hit("gf_ext_w"));
    pickInWalkthrough(null);
    expect(useExploreStore.getState().picked).toBeNull();
    expect(useEditorStore.getState().selection).toEqual([]);
  });
});
