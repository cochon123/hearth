import { showPreview } from "@/editor/turn-preview.fixtures";
import "@/editor/studio-ready.fixtures";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useLayoutEffect, useState } from "react";
import { afterEach, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import { useEditorStore } from "./store";
import { usePaintedModel } from "./painted-model";



afterEach(() => {
  cleanup();
  for (const turn of Object.values(useEditorStore.getState().agentTurns)) {
    useEditorStore.getState().finishServedTurn(turn.turnId, "discarded");
  }
});

it.each([false, true])("paints a drop immediately, including during a design pass (%s)", (drawing) => {
  useEditorStore.getState().loadModel({ ...createEmptyHouse(), id: "painted-drop", name: "start" });
  if (drawing) showPreview("painted-drop-turn", "Design");
  const painted: string[] = [];
  function Probe() {
    const model = usePaintedModel();
    const [preview, setPreview] = useState<string | null>(null);
    const shown = preview ?? model.name;
    useLayoutEffect(() => {
      painted.push(shown);
    });
    return (
      <>
        <button type="button" onClick={() => setPreview("moved")}>drag</button>
        <button
          type="button"
          onClick={() => {
            useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "moved" } }, "Move");
            setPreview(null);
          }}
        >
          drop
        </button>
      </>
    );
  }
  const view = render(<Probe />);
  fireEvent.click(view.getByText("drag"));
  fireEvent.click(view.getByText("drop"));
  // Once the preview shows the new position, no frame may show the old one.
  expect(painted.slice(painted.indexOf("moved"))).not.toContain("start");
  expect(painted.at(-1)).toBe("moved");
});
