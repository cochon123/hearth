import "@/editor/studio-ready.fixtures";
import { beforeEach, describe, expect, it } from "vitest";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import { currentLayout } from "./layouts";
import { architectLayout } from "./layouts/architect";
import { simpleLayout } from "./layouts/simple";
import { IDLE_TOOLS } from "./tool-state";

const wall = { toolId: "wall", points: [{ x: 0, y: 0 }] };

beforeEach(() => {
  useEditorStore.getState().setSystem("architecture");
  useExperienceStore.getState().setMode("architect");
});

describe("the drawing tools are the layout's", () => {
  it("Simple has none: choosing it leaves Architect's tool and the wall it was drawing as they were", () => {
    architectLayout.tools.getState().setTool("wall");
    architectLayout.tools.getState().setDraft(wall);
    useExperienceStore.getState().setMode("beginner");
    expect(currentLayout()).toBe(simpleLayout);
    expect(simpleLayout.tools).toBeNull();
    expect(IDLE_TOOLS.getState()).toMatchObject({ activeToolId: "select", draft: null });
    useExperienceStore.getState().setMode("architect");
    expect(currentLayout().tools?.getState()).toMatchObject({ activeToolId: "wall", draft: wall });
  });

  it("the tools' API reads the tools it is handed, with the house from the editor", () => {
    architectLayout.tools.getState().setTool("room");
    architectLayout.tools.getState().setSnapMm(100);
    const api = useEditorStore.getState().getApi(architectLayout.tools);
    expect(api).toMatchObject({ activeToolId: "room", snapMm: 100, activeSystemId: "architecture" });
    expect(api.snapPoint({ x: 140, y: 260 })).toEqual({ x: 100, y: 300 });
    api.setTool("door");
    expect(architectLayout.tools.getState().activeToolId).toBe("door");
    expect(IDLE_TOOLS.getState().activeToolId).toBe("select");
    architectLayout.tools.getState().setSnapMm(50);
  });

  it("another system arms its first tool in every layout, which for a layout with no tools is picking", () => {
    architectLayout.tools.getState().setTool("wall");
    useEditorStore.getState().setSystem("plumbing");
    expect(architectLayout.tools.getState().activeToolId).toBe("select");
    expect(IDLE_TOOLS.getState().activeToolId).toBe("select");
  });

  it("another storey or another house drops what every layout was drawing", () => {
    const levels = useEditorStore.getState().model.levels;
    architectLayout.tools.getState().setDraft(wall);
    useEditorStore.getState().setLevel(levels[levels.length - 1]!.id);
    expect(architectLayout.tools.getState().draft).toBeNull();

    architectLayout.tools.getState().setTool("wall");
    architectLayout.tools.getState().setDraft(wall);
    useEditorStore.getState().newHouse();
    expect(architectLayout.tools.getState()).toMatchObject({ activeToolId: "select", draft: null });
  });
});
