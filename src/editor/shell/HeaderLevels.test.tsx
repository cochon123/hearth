import "@/editor/studio-ready.fixtures";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { buildSampleHouse } from "@/systems/sample";
import { useEditorStore } from "@/editor/store";
import { HeaderLevels, SystemsStrip } from "./CanvasPanel";
import { isPlanLayerVisible } from "@/systems/layer-visibility";

beforeEach(() => {
  useEditorStore.getState().loadModel(buildSampleHouse());
  useEditorStore.setState({ viewMode: "three", showAllLevels: true });
});

afterEach(() => {
  cleanup();
});

describe("HeaderLevels", () => {
  it("shows All next to the floors in 3D", () => {
    render(<HeaderLevels />);
    const all = screen.getByRole("button", { name: "All" });
    expect(all.getAttribute("aria-pressed")).toBe("true");
  });

  it("isolates a floor when that floor is picked", () => {
    render(<HeaderLevels />);
    const ground = useEditorStore.getState().model.levels.find((level) => level.order === 0)!;
    fireEvent.click(screen.getByRole("button", { name: ground.name }));
    expect(useEditorStore.getState().showAllLevels).toBe(false);
    expect(useEditorStore.getState().activeLevelId).toBe(ground.id);
  });

  it("returns to the whole house with All", () => {
    useEditorStore.setState({ showAllLevels: false });
    render(<HeaderLevels />);
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(useEditorStore.getState().showAllLevels).toBe(true);
  });

  it("keeps the pill under the picked floor when the strip is resized afterwards", () => {
    const observers: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    // jsdom lays nothing out: a tab sits where its place among the strip's buttons says.
    const offsetLeft = vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
      const bar = this.closest("[data-hearth-level-strip]");
      return bar ? [...bar.querySelectorAll("button")].indexOf(this as HTMLButtonElement) * 100 : 0;
    });
    try {
      const { container } = render(<HeaderLevels />);
      const ground = useEditorStore.getState().model.levels.find((level) => level.order === 0)!;
      const groundTab = screen.getByRole("button", { name: ground.name });
      fireEvent.click(groundTab);
      const pill = container.querySelector<HTMLElement>("[data-hearth-level-strip] > span[aria-hidden]")!;
      const under = pill.style.transform;
      expect(under).toBe(`translateX(${[...groundTab.parentElement!.querySelectorAll("button")].indexOf(groundTab as HTMLButtonElement) * 100}px)`);
      // The observers were set up before the pick; each must still seat the pill under the picked floor.
      for (const observer of observers) observer();
      expect(pill.style.transform).toBe(under);
    } finally {
      offsetLeft.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("hides All on the plan", () => {
    useEditorStore.setState({ viewMode: "plan" });
    render(<HeaderLevels />);
    expect(screen.queryByRole("button", { name: "All" })).toBeNull();
  });

  it("switches to lift-panel G / 1 / 2 labels past three storeys", () => {
    const model = useEditorStore.getState().model;
    const extras = [2, 3, 4].map((order) => ({
      id: `lvl_extra_${order}`,
      name: `Level ${order} · Grand Lobby`,
      elevationMm: 3000 * order,
      heightMm: 3000,
      order,
    }));
    useEditorStore.setState({
      model: { ...model, levels: [...model.levels, ...extras] },
    });
    render(<HeaderLevels />);
    expect(screen.getByRole("button", { name: /^G · / })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^1 · / })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Level 2 · Grand Lobby" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Main/ })).toBeNull();
    expect(document.querySelector("[data-hearth-level-strip]")?.getAttribute("data-compact")).toBe(
      "true",
    );
  });

  it("names storeys below the entrance B1, B2", () => {
    const model = useEditorStore.getState().model;
    const below = [-2, -1].map((order) => ({
      id: `lvl_below_${-order}`,
      name: `Basement ${-order}`,
      elevationMm: 3000 * order,
      heightMm: 3000,
      order: order - 10,
    }));
    const above = { id: "lvl_above", name: "Attic", elevationMm: 9000, heightMm: 2400, order: 50 };
    useEditorStore.setState({ model: { ...model, levels: [...below, ...model.levels, above] } });
    render(<HeaderLevels />);
    expect(screen.getByRole("button", { name: "B2 · Basement 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "B1 · Basement 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^G · / })).toBeTruthy();
  });
});

describe("SystemsStrip", () => {
  beforeEach(() => {
    useEditorStore.setState({ hiddenSystemIds: [], activeSystemId: "architecture" });
  });

  it("toggles a system without switching the others off", () => {
    render(
      <TooltipProvider>
        <SystemsStrip />
      </TooltipProvider>,
    );
    const plumbing = screen.getByRole("button", { name: "Plumbing" });
    const furnishings = screen.getByRole("button", { name: "Furnishings" });
    expect(plumbing.getAttribute("aria-pressed")).toBe("true");
    expect(furnishings.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(plumbing);
    expect(useEditorStore.getState().hiddenSystemIds).toEqual(["plumbing"]);
    expect(useEditorStore.getState().activeSystemId).toBe("architecture");
    expect(plumbing.getAttribute("aria-pressed")).toBe("false");
    expect(furnishings.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(furnishings);
    expect(useEditorStore.getState().hiddenSystemIds).toEqual(["plumbing", "furnishings"]);
    expect(furnishings.getAttribute("aria-pressed")).toBe("false");
  });

  it("offers no switch for finishes, which only draw while being worked on", () => {
    useEditorStore.setState({ hiddenSystemIds: ["finishes"] });
    render(
      <TooltipProvider>
        <SystemsStrip />
      </TooltipProvider>,
    );
    expect(screen.queryByRole("button", { name: "Finishes" })).toBeNull();
    expect(isPlanLayerVisible({ systemId: "finishes", hiddenSystemIds: ["finishes"] })).toBe(true);
  });

  it("shows a hidden system again on the next click", () => {
    useEditorStore.setState({ hiddenSystemIds: ["electrical"] });
    render(
      <TooltipProvider>
        <SystemsStrip />
      </TooltipProvider>,
    );
    const electrical = screen.getByRole("button", { name: "Electrical" });
    expect(electrical.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(electrical);
    expect(useEditorStore.getState().hiddenSystemIds).toEqual([]);
    expect(electrical.getAttribute("aria-pressed")).toBe("true");
  });
});
