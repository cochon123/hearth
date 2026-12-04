import { showPreview } from "@/editor/turn-preview.fixtures";
import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserInputPart } from "@/agent/contracts";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DEFAULT_AI_SETTINGS } from "@/editor/ai/settings";
import { useComposerDraftStore } from "@/editor/chat/composer/composerDraftStore";
import type { ComposerPromptEditorHandle } from "@/editor/chat/composer/ComposerPromptEditor";
import { useEditorStore } from "@/editor/store";
import { dressingPiece } from "@hearth/look/props/dressing-selection";
import { readVisit } from "@hearth/scene";
import { compiledFor } from "@/explore/build/compiled-sync";
import { buildSampleHouse } from "@/systems/sample";
import { useExploreStore } from "@/explore/store";
import { SelectionCard } from "@/explore/ui/SelectionCard";
import { useSelectionChatStore } from "@/explore/ui/selection-chat-store";
import { createEmptyHouse } from "@/core/samples/empty";
import { EMPTY_LOT_PROMPTS } from "@/editor/ai/suggestions";
import { isWholeHouseTurnInput } from "@/agent/client/use-agent";
import { ChatColumn } from "./ChatColumn";

const chrome = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/editor/chat/AgentSession", () => ({
  useAgentChrome: () => chrome.current,
  useThreadView: () => ({ view: { rows: [] } }),
}));
vi.mock("@/explore/textures", () => ({ lookPreview: async () => null }));
// Keep the editor input deterministic; exercise the real composer submission,
// draft store, selection serialization, portal and turn completion together.
vi.mock("@/editor/chat/composer/ComposerPromptEditor", () => ({
  ComposerPromptEditor: forwardRef<ComposerPromptEditorHandle, {
    initialText?: string; focusRequest?: object | null;
    onDocChange: (text: string, nodes: { type: "text"; text: string }[]) => void;
    onSend: () => void;
  }>(function PromptEditor(props, ref) {
    const [text, setText] = useState(props.initialText ?? "");
    const field = useRef<HTMLTextAreaElement>(null);
    useEffect(() => { if (props.focusRequest) field.current?.focus(); }, [props.focusRequest]);
    useImperativeHandle(ref, () => ({
      serialize: () => [{ type: "text", text }],
      getText: () => text,
      setText,
      clear: () => setText(""),
      focus: () => field.current?.focus(),
      hasProse: () => text.trim().length > 0,
      insertImages: () => {},
      insertDoc: () => {},
      removeImage: () => {},
    }));
    return <textarea ref={field} data-test-editor aria-label="Message Hearth" value={text}
      onChange={(e) => { setText(e.target.value); props.onDocChange(e.target.value, [{ type: "text", text: e.target.value }]); }}
      onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); props.onSend(); } }} />;
  }),
}));

const house = buildSampleHouse();
// what the walkthrough reads of the house: the card is worded from it
const visit = readVisit(compiledFor(house));
const piece = Object.values(house.elements).find((el) => el.kind === "furnishings.object")!;
const picked = { elementId: piece.id, point: [0, 1, 0] as [number, number, number], distanceM: 2 };

beforeEach(() => {
  useEditorStore.getState().loadModel(house);
  useEditorStore.setState({ selection: [piece.id], viewMode: "explore", agentTurns: {}, drawing: false });
  useExploreStore.getState().resetVisit();
  useExploreStore.getState().setShownVisit(visit);
  useExploreStore.setState({ picked, includeView: false });
  useSelectionChatStore.setState({ run: null, floating: false, composerHost: null });
  useComposerDraftStore.setState({ drafts: {}, sentHistory: {} });
  chrome.current = {
    threadId: "selection-thread", running: false, stopping: false, blockingQuestion: false,
    discussionStarted: false,
    agent: {
      models: [], providers: [], settings: DEFAULT_AI_SETTINGS,
      auth: { authenticated: true, authMethod: "chatgpt", connection: "connected" },
      setSettings: vi.fn(), rehearsalName: null,
    },
    steer: vi.fn().mockResolvedValue(undefined), stop: vi.fn(),
  };
});

afterEach(cleanup);

function Studio({ floating, onSend }: { floating: boolean; onSend: (parts: UserInputPart[]) => Promise<string> }) {
  return <TooltipProvider><ChatColumn draft={false} onSend={onSend} floatingComposer={floating} /><SelectionCard /></TooltipProvider>;
}

describe("selection composer", () => {
  it("keeps characters typed before the rich editor loads", async () => {
    render(<Studio floating onSend={vi.fn().mockResolvedValue("turn-one")} />);
    // (the composer is its own chunk, loaded just after the shell paints: it is there a moment after the first render)
    const fallback = await screen.findByRole("textbox", { name: "Message Hearth" });
    fireEvent.change(fallback, { target: { value: "First characters" } });
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message Hearth" }).hasAttribute("data-test-editor")).toBe(true));
    expect((screen.getByRole("textbox", { name: "Message Hearth" }) as HTMLTextAreaElement).value).toBe("First characters");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Message Hearth" })));
  });

  it("passes the clicked decoration's exact identity and room name to Hearth", async () => {
    const room = visit.rooms.find(room => room.name === "Kitchen")!;
    expect(room).toBeDefined();
    const decoration = dressingPiece(room.id, ["plant", "floor-plant"], 0);
    useEditorStore.setState({ selection: [] });
    useExploreStore.setState({ picked: { ...picked, elementId: decoration.id } });
    const onSend = vi.fn<(parts: UserInputPart[]) => Promise<string>>().mockResolvedValue("turn-one");
    render(<Studio floating={false} onSend={onSend} />);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message Hearth" }).hasAttribute("data-test-editor")).toBe(true));
    const field = screen.getByRole("textbox", { name: "Message Hearth" });
    expect(document.querySelector("[data-mention-chip]")?.textContent).toContain("Floor plant in Kitchen");
    fireEvent.change(field, { target: { value: "Remove this" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    expect(onSend.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([
      { type: "mention", kind: "selection", ids: [decoration.id], label: "Floor plant in Kitchen" },
      { type: "text", text: "Remove this" },
    ]));
  });

  it("shows the selection as a composer chip and the chip dismisses the bubble", async () => {
    render(<Studio floating onSend={vi.fn().mockResolvedValue("turn-one")} />);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message Hearth" }).hasAttribute("data-test-editor")).toBe(true));
    expect(document.querySelector("[data-mention-chip]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove selection" }));
    expect(useExploreStore.getState().picked).toBeNull();
    expect(screen.queryByLabelText("What you clicked")).toBeNull();
  });

  it("keeps the composer in the conversation beside the view, focused, while the card offers quick changes", async () => {
    useExploreStore.setState({ picked: null });
    render(<Studio floating={false} onSend={vi.fn().mockResolvedValue("turn-one")} />);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message Hearth" }).hasAttribute("data-test-editor")).toBe(true));
    act(() => useExploreStore.getState().setPicked({ ...picked }));
    expect(screen.getByLabelText("What you clicked")).toBeTruthy();
    const field = screen.getByRole("textbox", { name: "Message Hearth" });
    expect(field.closest("[data-hearth-selection-bubble]")).toBeNull();
    expect(screen.getAllByRole("textbox", { name: "Message Hearth" })).toHaveLength(1);
    expect(document.activeElement).toBe(field);
  });

  it("moves the draft between the bubble and conversation, with only one editor", async () => {
    const onSend = vi.fn().mockResolvedValue("turn-one");
    const { rerender } = render(<Studio floating onSend={onSend} />);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message Hearth" }).hasAttribute("data-test-editor")).toBe(true));
    const field = screen.getByRole("textbox", { name: "Message Hearth" });
    expect(field.closest("[data-hearth-selection-bubble]")).toBeTruthy();
    fireEvent.change(field, { target: { value: "Make this warmer" } });
    rerender(<Studio floating={false} onSend={onSend} />);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Message Hearth" }) as HTMLTextAreaElement).value).toBe("Make this warmer"));
    expect(screen.getByRole("textbox", { name: "Message Hearth" }).closest("[data-hearth-selection-bubble]")).toBeNull();
    expect(screen.getAllByRole("textbox", { name: "Message Hearth" })).toHaveLength(1);
    rerender(<Studio floating onSend={onSend} />);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Message Hearth" }) as HTMLTextAreaElement).value).toBe("Make this warmer"));
  });

  it("puts the card away once a message about it goes out from the conversation", async () => {
    const onSend = vi.fn<(parts: UserInputPart[]) => Promise<string>>().mockResolvedValue("turn-one");
    render(<Studio floating={false} onSend={onSend} />);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message Hearth" }).hasAttribute("data-test-editor")).toBe(true));
    const field = screen.getByRole("textbox", { name: "Message Hearth" });
    fireEvent.change(field, { target: { value: "Paint it sage" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    expect(onSend.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([
      { type: "text", text: "Paint it sage" },
      expect.objectContaining({ type: "mention", ids: [piece.id] }),
    ]));
    await waitFor(() => expect(useExploreStore.getState().picked).toBeNull());
    expect(screen.queryByLabelText("What you clicked")).toBeNull();
    expect(useSelectionChatStore.getState().run).toBeNull();
  });

  it("sends text and selection through the conversation and dismisses when that turn ends", async () => {
    const onSend = vi.fn<(parts: UserInputPart[]) => Promise<string>>(async () => {
      showPreview("turn-one", "Make this warmer", house.id);
      return "turn-one";
    });
    render(<Studio floating onSend={onSend} />);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message Hearth" }).hasAttribute("data-test-editor")).toBe(true));
    const field = screen.getByRole("textbox", { name: "Message Hearth" });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "Make this warmer" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    expect(onSend.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([
      { type: "text", text: "Make this warmer" },
      expect.objectContaining({ type: "mention", ids: [piece.id] }),
    ]));
    await waitFor(() => expect(screen.getByLabelText("Hearth is working")).toBeTruthy());
    await waitFor(() => expect(useSelectionChatStore.getState().run?.turnId).toBe("turn-one"));
    act(() => useEditorStore.getState().finishServedTurn("turn-one", "discarded"));
    expect(screen.queryByLabelText("Hearth is working")).toBeNull();
    expect(useExploreStore.getState().picked).toBeNull();
    expect(useComposerDraftStore.getState().getDraft("selection-thread").text).toBe("");
  });
});

describe("composer connection and first asks", () => {
  const agentWith = (auth: Record<string, unknown>) => {
    chrome.current = { ...chrome.current, agent: { ...(chrome.current.agent as object), auth } };
  };

  it("waits calmly while the AI is still answering, and asks for a sign-in only once it is needed", async () => {
    useExploreStore.setState({ picked: null });
    agentWith({ authenticated: false, authMethod: "none", connection: "connecting" });
    const { rerender } = render(<Studio floating={false} onSend={vi.fn()} />);
    expect(screen.getByText("Connecting to your AI…")).toBeTruthy();
    expect(screen.queryByText("Hearth needs an AI to draw with you.")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull();
    agentWith({ authenticated: false, authMethod: "none", connection: "needs-sign-in" });
    rerender(<Studio floating={false} onSend={vi.fn()} />);
    expect(screen.queryByText("Connecting to your AI…")).toBeNull();
    expect(screen.getByText("Hearth needs an AI to draw with you.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Connect/ })).toBeTruthy();
  });

  it("asks for a house on an empty lot and sends each starter as a whole house", async () => {
    useEditorStore.setState({ model: createEmptyHouse(), selection: [], viewMode: "plan" });
    useExploreStore.setState({ picked: null });
    const onSend = vi.fn<(parts: UserInputPart[]) => Promise<string>>().mockResolvedValue("turn-one");
    render(<TooltipProvider><ChatColumn draft onSend={onSend} /></TooltipProvider>);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message Hearth" }).hasAttribute("data-test-editor")).toBe(true));
    expect(screen.getByRole("heading", { name: "What should this house become?" })).toBeTruthy();
    for (const prompt of EMPTY_LOT_PROMPTS) {
      fireEvent.click(screen.getByRole("button", { name: prompt }));
    }
    expect(onSend).toHaveBeenCalledTimes(EMPTY_LOT_PROMPTS.length);
    for (const [parts] of onSend.mock.calls) expect(isWholeHouseTurnInput(parts)).toBe(true);
  });

  it("does not treat an edit to an existing house as a whole house", async () => {
    useExploreStore.setState({ picked: null });
    useEditorStore.setState({ selection: [], viewMode: "plan" });
    const onSend = vi.fn<(parts: UserInputPart[]) => Promise<string>>().mockResolvedValue("turn-one");
    render(<Studio floating={false} onSend={onSend} />);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message Hearth" }).hasAttribute("data-test-editor")).toBe(true));
    const field = screen.getByRole("textbox", { name: "Message Hearth" });
    fireEvent.change(field, { target: { value: "Paint it sage" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    expect(isWholeHouseTurnInput(onSend.mock.calls[0]![0])).toBe(false);
  });
});
