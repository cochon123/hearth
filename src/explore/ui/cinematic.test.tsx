import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { isRoom } from "@/core/model/guards";
import { useEditorStore } from "@/editor/store";
import { buildSampleHouse } from "@/systems/sample";
import type { ExplorePose } from "../contracts";
import { useExploreStore } from "../store";
import { ExploreHud } from "./ExploreHud";
import { ARRIVAL_MS } from "./use-arrival";
import { useExploreUiStore } from "./ui-store";

vi.mock("../panel-actions", () => ({ runPanelControl: () => ({ ok: true }) }));
vi.mock("../textures", () => ({ lookPreview: async () => null }));

const house = buildSampleHouse();
const rooms = Object.values(house.elements).filter(isRoom);
const roomA = rooms[0]!;

function pose(roomId: string | null): ExplorePose {
  return { position: [1, 1.6, 1], yaw: 0, pitch: 0, levelId: roomA.levelId, roomId };
}

function mount() {
  return render(
    <TooltipProvider>
      <ExploreHud />
    </TooltipProvider>,
  );
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function reduceMotion(reduced: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduced && query.includes("reduce"),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
}

const arrival = () => document.querySelector("[data-hearth-explore-arrival]");
const controls = () => document.querySelector("[data-hearth-explore-controls]")?.getAttribute("data-hearth-explore-controls");

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  vi.useFakeTimers();
  reduceMotion(false);
  useEditorStore.setState({ model: house });
  useExploreStore.getState().resetVisit();
  useExploreUiStore.setState({ hintDismissed: true, clearView: false });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("arrival", () => {
  it("opens with the house name, the time of day in words and bars, then hands over to the controls", () => {
    useExploreStore.setState({ status: "preparing", timeOfDay: 17.5, pose: pose(null) });
    mount();
    expect(arrival()).toBeNull();

    act(() => useExploreStore.getState().setStatus("ready"));
    expect(arrival()?.textContent).toContain(house.name || "Your house");
    expect(arrival()?.textContent).toContain("Late afternoon");
    expect(arrival()?.querySelectorAll(".bg-black")).toHaveLength(2);
    expect(controls()).toBe("hidden");
    expect(document.querySelector("[data-hearth-explore-controls]")?.hasAttribute("inert")).toBe(true);

    advance(ARRIVAL_MS.full.title);
    expect(arrival()?.getAttribute("data-stage")).toBe("leaving");
    advance(ARRIVAL_MS.full.leaving);
    expect(arrival()?.getAttribute("data-stage")).toBe("revealing");
    expect(controls()).toBe("shown");
    expect(document.querySelector("[data-hearth-explore-controls]")?.hasAttribute("inert")).toBe(false);

    advance(ARRIVAL_MS.full.revealing);
    expect(arrival()).toBeNull();
    expect(controls()).toBe("shown");
  });

  it("has no bars with reduced motion, only a short title", () => {
    reduceMotion(true);
    useExploreStore.setState({ status: "preparing", pose: pose(null) });
    mount();
    act(() => useExploreStore.getState().setStatus("ready"));
    expect(arrival()?.textContent).toContain(house.name || "Your house");
    expect(arrival()?.querySelectorAll(".bg-black")).toHaveLength(0);
    advance(ARRIVAL_MS.reduced.title);
    expect(controls()).toBe("shown");
    advance(ARRIVAL_MS.reduced.revealing);
    expect(arrival()).toBeNull();
    expect(controls()).toBe("shown");
  });

  it("does not replay when the person comes back to a house that is already open", () => {
    useExploreStore.setState({ status: "ready", pose: pose(null) });
    mount();
    expect(arrival()).toBeNull();
    expect(controls()).toBe("shown");
  });
});

describe("clearing the view", () => {
  beforeEach(() => {
    useExploreStore.setState({ status: "ready", pose: pose(roomA.id) });
  });

  it("hides every control with H, says how to bring them back, and shows them again with H", () => {
    mount();
    expect(screen.getByRole("toolbar", { name: "View" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "h" });
    expect(controls()).toBe("hidden");
    expect(document.querySelector("[data-hearth-explore-controls]")?.hasAttribute("inert")).toBe(true);
    expect(screen.getByText(/to bring the controls back/)).toBeTruthy();
    fireEvent.keyDown(window, { key: "h" });
    expect(controls()).toBe("shown");
    expect(screen.queryByText(/to bring the controls back/)).toBeNull();
  });

  it("is offered from the view controls", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Hide the controls" }));
    expect(useExploreUiStore.getState().clearView).toBe(true);
    expect(controls()).toBe("hidden");
  });

  it("ignores H while typing and leaves X-ray, walking and the map keys alone", () => {
    mount();
    const field = document.createElement("input");
    document.body.appendChild(field);
    fireEvent.keyDown(field, { key: "h" });
    field.remove();
    expect(controls()).toBe("shown");
    fireEvent.keyDown(window, { key: "h", ctrlKey: true });
    fireEvent.keyDown(window, { key: "H", shiftKey: true });
    expect(controls()).toBe("shown");
    fireEvent.keyDown(window, { key: "h" });
    fireEvent.keyDown(window, { key: "x" });
    expect(useExploreStore.getState().xray.on).toBe(true);
  });

  it("still asks for a second Esc to leave while cleared", () => {
    mount();
    fireEvent.keyDown(window, { key: "h" });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByText("Press Esc again to leave")).toBeTruthy();
  });

  it("is never offered on a phone, where no key could bring the controls back", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(390);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(844);
    try {
      useExploreUiStore.setState({ clearView: true });
      mount();
      expect(useExploreUiStore.getState().narrow).toBe(true);
      expect(useExploreUiStore.getState().clearView).toBe(false);
      expect(screen.getByRole("toolbar", { name: "View" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Hide the controls" })).toBeNull();
      fireEvent.keyDown(window, { key: "h" });
      expect(controls()).toBe("shown");
      expect(screen.queryByText(/to bring the controls back/)).toBeNull();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("starts the next visit with the controls showing", () => {
    const first = mount();
    fireEvent.keyDown(window, { key: "h" });
    expect(useExploreUiStore.getState().clearView).toBe(true);
    first.unmount();
    expect(useExploreUiStore.getState().clearView).toBe(false);
  });
});

describe("opening screen", () => {
  it("draws the plan as the house is made ready and keeps the progress readable", async () => {
    // the building is made in an idle moment, after the compiler's modules load: that runs on real time
    vi.useRealTimers();
    reduceMotion(true);
    useExploreStore.setState({ status: "preparing", progress: { label: "Laying the floors", fraction: 0 } });
    mount();
    const bar = screen.getByRole("progressbar");
    const walls = () => [...bar.querySelectorAll("svg line[stroke-dasharray]")];
    // the plan is the compiler's building, drawn the moment it is made
    await waitFor(() => expect(walls().length).toBeGreaterThan(4), { timeout: 15000 });
    expect(walls().every((line) => line.getAttribute("stroke-dashoffset") === "1")).toBe(true);
    expect(bar.getAttribute("aria-valuenow")).toBe("0");

    act(() => useExploreStore.getState().setProgress("Setting the light", 1));
    expect(walls().every((line) => line.getAttribute("stroke-dashoffset") === "0")).toBe(true);
    expect(bar.getAttribute("aria-valuenow")).toBe("100");
    expect(screen.getByRole("button", { name: /Back to/ })).toBeTruthy();
  }, 30000);

  it("falls back to a plain line for a house with nothing drawn yet", () => {
    useEditorStore.setState({ model: { ...house, elements: {} } });
    useExploreStore.setState({ status: "preparing", progress: { label: "", fraction: 0.4 } });
    mount();
    expect(screen.getByRole("progressbar").querySelector("svg")).toBeNull();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");
  });
});
