import "@/editor/studio-ready.fixtures";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { useEditorStore } from "@/editor/store";
import { HiddenElementsBar } from "./HiddenElementsBar";

beforeEach(() => {
  useEditorStore.getState().loadModel(buildSampleHouse());
  useEditorStore.setState({
    viewMode: "three",
    showAllLevels: true,
    hiddenElementIds: [],
  });
});

afterEach(() => {
  cleanup();
});

describe("HiddenElementsBar", () => {
  it("stays away when a single floor is isolated — All lives in the header", () => {
    useEditorStore.setState({ showAllLevels: false });
    const { container } = render(<HiddenElementsBar />);
    expect(container.querySelector("[data-hearth-visibility-bar]")).toBeNull();
  });

  it("lists hidden elements and can show them", async () => {
    const id = Object.keys(useEditorStore.getState().model.elements)[0]!;
    useEditorStore.setState({ hiddenElementIds: [id] });
    render(<HiddenElementsBar />);
    expect(await screen.findByText("1 hidden")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    await waitFor(() => {
      expect(useEditorStore.getState().hiddenElementIds).toEqual([]);
    });
  });
});
