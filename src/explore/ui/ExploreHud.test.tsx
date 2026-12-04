import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { resolveWallFaceRoom } from "@/agent/tools/finish-words";
import { isRoom, isWall } from "@/core/model/guards";
import { createEmptyHouse } from "@/core/samples/empty";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import { readVisit } from "@hearth/scene";
import { buildSampleHouse } from "@/systems/sample";
import { compiledFor } from "../build/compiled-sync";
import type { ExploreHit, ExplorePanel, PanelBinding } from "../contracts";
import { useExploreStore } from "../store";
import { pickInWalkthrough } from "../pick";
import { openMaterialPanel } from "./quick-panels";
import { ExploreHud } from "./ExploreHud";
import { PanelCard, PanelsDock } from "./PanelsDock";
import { SelectionCard } from "./SelectionCard";
import { useExploreUiStore } from "./ui-store";
import { useSelectionChatStore, beginSelectionPrompt, attachSelectionPromptTurn, finishSelectionPrompt } from "./selection-chat-store";

const runPanelControl = vi.hoisted(() => vi.fn<(...args: unknown[]) => { ok: boolean; message?: string }>(() => ({ ok: true })));

vi.mock("../panel-actions", () => ({ runPanelControl: (...args: unknown[]) => runPanelControl(...args) }));
vi.mock("../textures", () => ({ lookPreview: async () => null }));

const house = buildSampleHouse();
// what the walkthrough reads of the house (the building the card is worded from)
const visit = readVisit(compiledFor(house));

function show(ui: ReactElement) {
  return render(<TooltipProvider>{ui}</TooltipProvider>);
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

function hit(elementId: string, extra: Partial<ExploreHit> = {}): ExploreHit {
  return { elementId, point: [0, 1.2, 0], distanceM: 2, ...extra };
}

beforeEach(() => {
  useSelectionChatStore.setState({ floating: true, panelsInChat: [], composerHost: null, run: null });
  runPanelControl.mockClear();
  useEditorStore.setState({ model: house });
  useExploreStore.getState().resetVisit();
  useExploreStore.getState().setShownVisit(visit);
  useExploreStore.setState({ panels: [] });
  useExploreUiStore.setState({ hintDismissed: true });
});

afterEach(() => {
  cleanup();
  useExperienceStore.setState({ mode: "architect" });
});

describe("ExploreHud", () => {
  it("shows the welcome while the house is being made ready", () => {
    useExploreStore.setState({ status: "preparing", progress: { fraction: 0.4, label: "Laying the floors" } });
    show(<ExploreHud />);
    expect(screen.getByText(house.name || "Your house")).toBeTruthy();
    expect(screen.getByText("Laying the floors")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");
    expect(screen.queryByRole("toolbar", { name: "View" })).toBeNull();
  });

  it("shows the controls once ready, without a location label", () => {
    const room = Object.values(house.elements).find(isRoom)!;
    useExploreStore.setState({
      status: "ready",
      pose: { position: [1, 1.6, 1], yaw: 0, pitch: 0, levelId: room.levelId, roomId: room.id },
    });
    show(<ExploreHud />);
    expect(screen.getByRole("toolbar", { name: "View" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Leave the walkthrough" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Leave a note" })).toBeNull();
    expect(screen.queryByRole("button", { name: /switch to (flying|walking)/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Tape measure" })).toBeTruthy();
    // Nothing to compare until the house has changed, so no button that cannot work.
    expect(screen.queryByRole("button", { name: "See it before the change" })).toBeNull();
    expect(screen.getByRole("button", { name: "Hide the furniture" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Daylight/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Take a picture of this view" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Look" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Go to" })).toBeNull();
    expect(screen.queryByLabelText(/You are in/)).toBeNull();
  });

  it("gives a phone on its side the phone controls, and a desk the desk ones", () => {
    const size = (width: number, height: number) => {
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(height);
    };
    useExploreStore.setState({ status: "ready" });
    try {
      size(844, 390);
      show(<ExploreHud />);
      expect(useExploreUiStore.getState().narrow).toBe(true);
      expect(screen.queryByRole("complementary", { name: "Map of the house" })).toBeNull();
      cleanup();
      size(1280, 800);
      show(<ExploreHud />);
      expect(useExploreUiStore.getState().narrow).toBe(false);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("arms the tape, hides furniture, and cancels the tool with Esc", () => {
    useExploreStore.setState({ status: "ready" });
    show(<ExploreHud />);
    fireEvent.click(screen.getByRole("button", { name: "Tape measure" }));
    expect(useExploreStore.getState().tool).toBe("measure");
    expect(screen.getByText("Click the view, then aim and click to start the tape")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useExploreStore.getState().tool).toBe("select");
    fireEvent.keyDown(window, { key: "t" });
    expect(useExploreStore.getState().tool).toBe("measure");
    fireEvent.keyDown(window, { key: "t" });
    expect(useExploreStore.getState().tool).toBe("select");
    fireEvent.click(screen.getByRole("button", { name: "Hide the furniture" }));
    expect(useExploreStore.getState().empty).toBe(true);
    expect(screen.getByRole("button", { name: "Show the furniture" })).toBeTruthy();
  });

  it("shows before and after only once the house has changed: a tap stays, a hold peeks", () => {
    useExploreStore.setState({ status: "ready", hasBefore: true });
    show(<ExploreHud />);
    const now = vi.spyOn(performance, "now");
    try {
      // A quick tap switches to the old house and leaves it there.
      let button = screen.getByRole("button", { name: "See it before the change" });
      now.mockReturnValue(1000);
      fireEvent.pointerDown(button, { button: 0 });
      expect(useExploreStore.getState().comparing).toBe(true);
      now.mockReturnValue(1100);
      fireEvent.pointerUp(button);
      expect(useExploreStore.getState().comparing).toBe(true);
      // The next tap brings the house back.
      button = screen.getByRole("button", { name: "Back to now" });
      now.mockReturnValue(2000);
      fireEvent.pointerDown(button, { button: 0 });
      expect(useExploreStore.getState().comparing).toBe(false);
      fireEvent.pointerUp(button);
      // Holding shows the old house only while held.
      button = screen.getByRole("button", { name: "See it before the change" });
      now.mockReturnValue(3000);
      fireEvent.pointerDown(button, { button: 0 });
      expect(useExploreStore.getState().comparing).toBe(true);
      now.mockReturnValue(4000);
      fireEvent.pointerUp(button);
      expect(useExploreStore.getState().comparing).toBe(false);
    } finally {
      now.mockRestore();
    }
  });

  it("puts the house back when a held peek is cut short by the toolbar folding", () => {
    useExploreStore.setState({ status: "ready", hasBefore: true });
    const size = (width: number, height: number) => {
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(height);
    };
    try {
      show(<ExploreHud />);
      const button = screen.getByRole("button", { name: "See it before the change" });
      fireEvent.pointerDown(button, { button: 0 });
      expect(useExploreStore.getState().comparing).toBe(true);
      // The conversation comes back, the view narrows, and the held button is gone before the finger lifts.
      size(700, 800);
      act(() => window.dispatchEvent(new Event("resize")));
      cleanup();
      expect(useExploreStore.getState().comparing).toBe(false);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("keeps a completed tap on 'Before' when the toolbar folds afterwards", () => {
    useExploreStore.setState({ status: "ready", hasBefore: true });
    show(<ExploreHud />);
    const button = screen.getByRole("button", { name: "See it before the change" });
    fireEvent.pointerDown(button, { button: 0 });
    fireEvent.pointerUp(button);
    cleanup();
    expect(useExploreStore.getState().comparing).toBe(true);
  });

  it("taps and holds 'Before' in the More menu as the button in the row does", async () => {
    useExploreStore.setState({ status: "ready", hasBefore: true });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(390);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(844);
    const now = vi.spyOn(performance, "now");
    try {
      show(<ExploreHud />);
      fireEvent.pointerDown(screen.getByRole("button", { name: "More ways to look" }), { button: 0 });
      fireEvent.click(screen.getByRole("button", { name: "More ways to look" }));
      let row = await screen.findByRole("button", { name: "See it before the change" });
      expect(row.getAttribute("aria-pressed")).toBe("false");
      // A tap keeps the old house on.
      now.mockReturnValue(1000);
      fireEvent.pointerDown(row, { button: 0 });
      now.mockReturnValue(1100);
      fireEvent.pointerUp(row);
      expect(useExploreStore.getState().comparing).toBe(true);
      row = screen.getByRole("button", { name: "Back to now" });
      expect(row.getAttribute("aria-pressed")).toBe("true");
      now.mockReturnValue(2000);
      fireEvent.pointerDown(row, { button: 0 });
      fireEvent.pointerUp(row);
      expect(useExploreStore.getState().comparing).toBe(false);
      // A hold peeks only while held.
      row = screen.getByRole("button", { name: "See it before the change" });
      now.mockReturnValue(3000);
      fireEvent.pointerDown(row, { button: 0 });
      expect(useExploreStore.getState().comparing).toBe(true);
      now.mockReturnValue(4000);
      fireEvent.pointerUp(row);
      expect(useExploreStore.getState().comparing).toBe(false);
      // A hold cut short (the pointer is taken) puts the house back too.
      now.mockReturnValue(5000);
      fireEvent.pointerDown(row, { button: 0 });
      fireEvent.pointerCancel(row);
      expect(useExploreStore.getState().comparing).toBe(false);
    } finally {
      now.mockRestore();
      vi.restoreAllMocks();
    }
  });

  it("tap, then hold, then release leaves 'Before' on, as the tap left it", () => {
    useExploreStore.setState({ status: "ready", hasBefore: true });
    show(<ExploreHud />);
    const now = vi.spyOn(performance, "now");
    try {
      const press = (name: string, from: number, to: number) => {
        const button = screen.getByRole("button", { name });
        now.mockReturnValue(from);
        fireEvent.pointerDown(button, { button: 0 });
        now.mockReturnValue(to);
        fireEvent.pointerUp(button);
      };
      press("See it before the change", 1000, 1100);
      expect(useExploreStore.getState().comparing).toBe(true);
      // Holding while it is on shows the house as it is now, and letting go brings the old house back.
      const hold = screen.getByRole("button", { name: "Back to now" });
      now.mockReturnValue(2000);
      fireEvent.pointerDown(hold, { button: 0 });
      expect(useExploreStore.getState().comparing).toBe(false);
      now.mockReturnValue(3000);
      fireEvent.pointerUp(hold);
      expect(useExploreStore.getState().comparing).toBe(true);
      // A tap on it now switches it off for good.
      press("Back to now", 4000, 4100);
      expect(useExploreStore.getState().comparing).toBe(false);
    } finally {
      now.mockRestore();
    }
  });

  it("lets only the card's plain background pass a second tap through, never its buttons or message box", () => {
    useEditorStore.setState({ model: house });
    const room = Object.values(house.elements).find(isRoom)!;
    useExploreStore.setState({ status: "ready", picked: hit(room.id, { surface: "floor", layer: "floor" }), settlingTap: true });
    show(<SelectionCard />);
    const card = screen.getByLabelText("What you clicked");
    // The card itself is click-through while a second tap may follow...
    expect(card.className).toContain("pointer-events-none");
    // ...but anything on it that can be pressed answers at once.
    expect(card.className).toContain("[&_button]:pointer-events-auto");
    expect(card.className).toContain("[&_textarea]:pointer-events-auto");
    expect(card.querySelector("[data-hearth-card-composer]")?.className ?? "").toContain("pointer-events-auto");
    act(() => useExploreStore.setState({ settlingTap: false }));
    expect(screen.getByLabelText("What you clicked").className).toContain("pointer-events-auto");
    expect(screen.getByLabelText("What you clicked").className).not.toContain("pointer-events-none");
  });

  it("changes the time of day from the view", async () => {
    useExploreStore.setState({ status: "ready", timeOfDay: 12.5 });
    show(<ExploreHud />);
    fireEvent.pointerDown(screen.getByRole("button", { name: /^Daylight/ }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("button", { name: /^Daylight/ }));
    fireEvent.click(await screen.findByRole("radio", { name: "Night" }));
    expect(useExploreStore.getState().timeOfDay).toBe(21.5);
  });

  it("moves between the times of day with the arrow keys and reads the slider as a time", async () => {
    useExploreStore.setState({ status: "ready", timeOfDay: 12.5 });
    show(<ExploreHud />);
    fireEvent.pointerDown(screen.getByRole("button", { name: /^Daylight/ }), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: /^Daylight/ }));
    const midday = await screen.findByRole("radio", { name: "Midday" });
    expect(midday.getAttribute("aria-checked")).toBe("true");
    midday.focus();
    fireEvent.keyDown(midday, { key: "ArrowRight" });
    await waitFor(() => expect(useExploreStore.getState().timeOfDay).toBe(18.5));
    expect(screen.getByRole("slider", { name: "Time of day" }).getAttribute("aria-valuetext")).toBe("6:30 pm");
  });

  it("explains a failure calmly and offers a way out", () => {
    useExploreStore.setState({ status: "error", error: "no webgl" });
    show(<ExploreHud />);
    expect(screen.getByText("The walkthrough did not open")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Back to/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/webgl|error/i);
  });

  it("toggles x-ray with the X key but not while typing", () => {
    useExploreStore.setState({ status: "ready" });
    show(<ExploreHud />);
    expect(useExploreStore.getState().xray.on).toBe(false);
    fireEvent.keyDown(window, { key: "x" });
    expect(useExploreStore.getState().xray.on).toBe(true);
    const field = document.createElement("input");
    document.body.appendChild(field);
    fireEvent.keyDown(field, { key: "x" });
    expect(useExploreStore.getState().xray.on).toBe(true);
    field.remove();
  });

  it("switches between walking and flying with F", () => {
    useExploreStore.setState({ status: "ready", navMode: "walk" });
    show(<ExploreHud />);
    fireEvent.keyDown(window, { key: "f" });
    expect(useExploreStore.getState().navMode).toBe("fly");
  });

  it("closes the selection card on the first Esc and asks for a second to leave", () => {
    const room = Object.values(house.elements).find(isRoom)!;
    useExploreStore.setState({ status: "ready", picked: hit(room.id, { surface: "floor" }) });
    show(<ExploreHud />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useExploreStore.getState().picked).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByText("Press Esc again to leave")).toBeTruthy();
  });

  it("shows a crosshair while captured and uses Esc to release before closing the selection or leaving", () => {
    const room = Object.values(house.elements).find(isRoom)!;
    useExploreStore.setState({ status: "ready", pointerLocked: true, picked: hit(room.id) });
    const exit = vi.fn(() => useExploreStore.getState().setPointerLocked(false));
    Object.defineProperty(document, "exitPointerLock", { configurable: true, value: exit });
    const { container } = show(<ExploreHud />);
    expect(container.querySelector("[data-hearth-explore-crosshair]")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(exit).toHaveBeenCalledOnce();
    expect(useExploreStore.getState().picked?.elementId).toBe(room.id);
    expect(container.querySelector("[data-hearth-explore-crosshair]")).toBeNull();
    expect(screen.queryByText("Press Esc again to leave")).toBeNull();
    Reflect.deleteProperty(document, "exitPointerLock");
  });
});

describe("SelectionCard", () => {
  it("keeps the selection card, with its colour and material, while the conversation is visible", () => {
    const room = Object.values(house.elements).find(isRoom)!;
    useExploreStore.setState({ picked: hit(room.id, { surface: "floor" }) });
    useSelectionChatStore.setState({ floating: false });
    render(<SelectionCard />);
    const card = screen.getByLabelText("What you clicked");
    expect(within(card).getByRole("button", { name: "Material" })).toBeTruthy();
    // The conversation keeps its composer; the card has no room for one.
    expect(useSelectionChatStore.getState().composerHost).toBeNull();
    useSelectionChatStore.setState({ floating: true });
  });

  it("shrinks after sending and dismisses on completion, even across layouts", () => {
    const room = Object.values(house.elements).find(isRoom)!;
    useExploreStore.setState({ picked: hit(room.id) });
    render(<SelectionCard />);
    expect(screen.getByLabelText("What you clicked").style.width).toBe("24rem");
    let run!: NonNullable<ReturnType<typeof beginSelectionPrompt>>;
    act(() => { run = beginSelectionPrompt("thread-one")!; });
    expect(screen.getByLabelText("Hearth is working").style.width).toBe("max-content");
    expect(screen.getByLabelText("Hearth is working").style.height).toBe("2.25rem");
    expect(screen.getByRole("status").textContent).toMatch(/Working on/);
    act(() => {
      attachSelectionPromptTurn(run, "turn-one");
      useSelectionChatStore.setState({ floating: false });
    });
    expect(screen.queryByRole("status")).toBeNull();
    act(() => useSelectionChatStore.setState({ floating: true }));
    expect(screen.getByLabelText("Hearth is working")).toBeTruthy();
    act(() => finishSelectionPrompt(run));
    expect(screen.queryByLabelText("Hearth is working")).toBeNull();
    expect(screen.queryByLabelText("What you clicked")).toBeNull();
  });

  it("leaves a newer selection alone when an earlier request finishes", () => {
    const rooms = Object.values(house.elements).filter(isRoom);
    useExploreStore.setState({ picked: hit(rooms[0]!.id) });
    const run = beginSelectionPrompt("thread-one")!;
    const next = hit(rooms[1]!.id);
    useExploreStore.setState({ picked: next });
    finishSelectionPrompt(run);
    expect(useExploreStore.getState().picked).toBe(next);
  });

  it("describes a wall face by the room it looks into", () => {
    const wall = Object.values(house.elements).find((el) => isWall(el) && resolveWallFaceRoom(house, el.id, "left"))!;
    const roomId = resolveWallFaceRoom(house, wall.id, "left")!;
    const room = house.elements[roomId];
    useExploreStore.setState({ picked: hit(wall.id, { surface: "left" }) });
    render(<SelectionCard />);
    const card = screen.getByLabelText("What you clicked");
    expect(card.textContent).toMatch(/Wall/);
    expect(card.textContent).toMatch(/faces the/);
    expect(card.textContent).toContain(room && isRoom(room) ? (room.name ?? "") : "");
    expect(within(card).getByRole("button", { name: "Material" })).toBeTruthy();
    expect(within(card).queryByRole("button", { name: /Ask about this/ })).toBeNull();
    expect(useSelectionChatStore.getState().composerHost).toBeTruthy();
  });

  it("names a floor after its room", () => {
    const room = Object.values(house.elements).find(isRoom)!;
    useExploreStore.setState({ picked: hit(room.id, { surface: "floor" }) });
    render(<SelectionCard />);
    expect(screen.getByLabelText("What you clicked").textContent).toMatch(/Floor/);
  });

  it("names furniture by what it is and offers material choices", () => {
    const piece = Object.values(house.elements).find((el) => el.kind === "furnishings.object")!;
    useExploreStore.setState({ picked: hit(piece.id, { surface: "body" }) });
    render(<SelectionCard />);
    const card = screen.getByLabelText("What you clicked");
    expect(card.textContent).not.toMatch(/wall|floor/i);
    expect(within(card).getByRole("button", { name: "Material" })).toBeTruthy();
  });

  it("puts a quick panel in the dock when Material is chosen", () => {
    const room = Object.values(house.elements).find(isRoom)!;
    useExploreStore.setState({ picked: hit(room.id, { surface: "floor" }) });
    render(<SelectionCard />);
    fireEvent.click(screen.getByRole("button", { name: "Material" }));
    const panels = useExploreStore.getState().panels;
    expect(panels).toHaveLength(1);
    expect(panels[0]!.controls[0]!.type).toBe("finish");
    expect(panels[0]!.createdBy).toBe("person");
  });

  it("leaves naming to the composer when the piece has no finish", () => {
    useExploreStore.setState({ picked: hit("ghost", { layer: "stair" }) });
    render(<SelectionCard />);
    const card = screen.getByLabelText("What you clicked");
    expect(card.textContent).not.toMatch(/Stairs|ghost/);
    expect(within(card).queryByRole("button", { name: "Close" })).toBeNull();
    expect(useSelectionChatStore.getState().composerHost).toBeTruthy();
  });

  it("shows nothing when nothing is picked and closes with the button", () => {
    const { container } = render(<SelectionCard />);
    expect(container.textContent).toBe("");
    const room = Object.values(house.elements).find(isRoom)!;
    act(() => useExploreStore.setState({ picked: hit(room.id, { surface: "floor" }) }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(useExploreStore.getState().picked).toBeNull();
  });
});

describe("PanelsDock", () => {
  const bind: PanelBinding = { kind: "commands", label: "Change it", commands: [{ type: "finishes.set", payload: { hostId: "x", color: "$value" } }] };
  const panel: ExplorePanel = {
    id: "p1",
    title: "Design the light",
    createdBy: "ai",
    controls: [
      { id: "h", type: "slider", label: "Wall height", min: 2000, max: 3600, step: 100, unit: "mm", value: 2400, bind },
      { id: "t", type: "toggle", label: "Mirror it", value: false, bind },
      { id: "c", type: "choice", label: "Finish", options: [{ label: "Matte", value: "matte" }, { label: "Gloss", value: "gloss" }], value: "matte", bind },
      { id: "b", type: "button", label: "Make it so", tone: "primary", bind },
      { id: "n", type: "note", text: "Ask me anything about this." },
    ],
  };

  it("renders every kind of control and marks the design partner's panels", () => {
    useExploreStore.setState({ panels: [panel] });
    show(<PanelsDock narrow={false} />);
    expect(screen.getByText("Design the light")).toBeTruthy();
    expect(screen.getByText("by Hearth")).toBeTruthy();
    expect(screen.getByText("2.40 m")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Mirror it" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Gloss" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Make it so" })).toBeTruthy();
    expect(screen.getByText("Ask me anything about this.")).toBeTruthy();
  });

  it("commits through runPanelControl", () => {
    useExploreStore.setState({ panels: [panel] });
    show(<PanelsDock narrow={false} />);
    fireEvent.click(screen.getByRole("radio", { name: "Gloss" }));
    expect(runPanelControl).toHaveBeenLastCalledWith(panel, panel.controls[2], "gloss");
    fireEvent.click(screen.getByRole("switch", { name: "Mirror it" }));
    expect(runPanelControl).toHaveBeenLastCalledWith(panel, panel.controls[1], true);
    fireEvent.click(screen.getByRole("button", { name: "Make it so" }));
    expect(runPanelControl).toHaveBeenLastCalledWith(panel, panel.controls[3], true);
  });

  it("says in plain words why a change did not go through", () => {
    runPanelControl.mockReturnValueOnce({ ok: false, message: "Nothing changed in the house." });
    useExploreStore.setState({ panels: [panel] });
    show(<PanelsDock narrow={false} />);
    fireEvent.click(screen.getByRole("radio", { name: "Gloss" }));
    expect(screen.getByRole("status").textContent).toBe("Nothing changed in the house.");
  });

  it("closes a panel and takes the person to what it is about", () => {
    const room = Object.values(house.elements).find(isRoom)!;
    useExploreStore.setState({ panels: [{ ...panel, anchorId: room.id }] });
    show(<PanelsDock narrow={false} />);
    fireEvent.click(screen.getByRole("button", { name: /^about:/ }));
    expect(useExploreStore.getState().navRequest?.target).toEqual({ kind: "element", elementId: room.id });
    fireEvent.click(screen.getByRole("button", { name: "Close Design the light" }));
    expect(useExploreStore.getState().panels).toHaveLength(0);
  });

  it("leaves out the panel the chat shows while the chat is beside the view", () => {
    useExploreStore.setState({ panels: [panel] });
    useSelectionChatStore.setState({ floating: false, panelsInChat: ["p1"] });
    show(<PanelsDock narrow={false} />);
    expect(screen.queryByText("Design the light")).toBeNull();
    cleanup();
    useSelectionChatStore.setState({ floating: true });
    show(<PanelsDock narrow={false} />);
    expect(screen.getByText("Design the light")).toBeTruthy();
    useSelectionChatStore.setState({ floating: false, panelsInChat: [] });
  });

  it("shows one panel at a time: a new one takes the place of the last", () => {
    const own: ExplorePanel = { ...panel, id: "p2", title: "Wall colour", createdBy: "person" };
    useExploreStore.getState().upsertPanel(panel);
    useExploreStore.getState().upsertPanel(own);
    expect(useExploreStore.getState().panels.map((p) => p.id)).toEqual(["p2"]);
    useExploreStore.getState().upsertPanel({ ...own, title: "Wall colour, again" });
    expect(useExploreStore.getState().panels.map((p) => p.title)).toEqual(["Wall colour, again"]);
  });

  it("puts the person's own panel away when they let go of the piece or pick another", () => {
    const rooms = Object.values(house.elements).filter(isRoom);
    pickInWalkthrough(hit(rooms[0]!.id, { surface: "floor" }));
    openMaterialPanel(house, hit(rooms[0]!.id, { surface: "floor" }));
    pickInWalkthrough(hit(rooms[0]!.id, { surface: "floor", point: [2, 0, 2] }));
    expect(useExploreStore.getState().panels).toHaveLength(1);
    pickInWalkthrough(hit(rooms[1]!.id, { surface: "floor" }));
    expect(useExploreStore.getState().panels).toHaveLength(0);
    openMaterialPanel(house, hit(rooms[1]!.id, { surface: "floor" }));
    pickInWalkthrough(null);
    expect(useExploreStore.getState().panels).toHaveLength(0);
    useExploreStore.setState({ panels: [panel] });
    pickInWalkthrough(hit(rooms[0]!.id));
    expect(useExploreStore.getState().panels).toEqual([panel]);
  });

  it("draws a panel quietly in the chat, without the view's glass", () => {
    show(<PanelCard panel={panel} inChat />);
    const card = screen.getByRole("article", { name: "Design the light" });
    expect(card.className).not.toMatch(/backdrop-blur/);
    expect(screen.queryByText("by Hearth")).toBeNull();
    expect(screen.getByRole("button", { name: "Close Design the light" })).toBeTruthy();
  });

  it("shows lengths in feet and inches for an imperial house", () => {
    useEditorStore.setState({ model: { ...createEmptyHouse(), settings: { ...createEmptyHouse().settings, units: "imperial" } } });
    useExploreStore.setState({ panels: [panel] });
    show(<PanelsDock narrow={false} />);
    expect(screen.getByText(/7.*10|7'/)).toBeTruthy();
  });
});
