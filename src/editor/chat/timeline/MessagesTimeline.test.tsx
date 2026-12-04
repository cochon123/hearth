import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode, Ref } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LegendListRef, MaintainScrollAtEndOptions } from "@legendapp/list/react";
import { MessagesTimeline } from "./MessagesTimeline";
import { projectThread } from "./project";
import { bedroomTurnEvents, liveRepeatedLooksEvents, liveWorkingEvents } from "./fixtures";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ImagePreviewProvider } from "@/editor/chat/image/ExpandedImagePreview";
import { EDIT_FROM_HERE } from "./copy";
import { followTimelineEnd } from "./timeline-context";
import type { TimelineRow } from "./types";
import type { TurnId } from "@/agent/contracts";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import { buildSampleHouse } from "@/systems/sample";



vi.mock("@/editor/canvas/agent-effects", () => ({
  useCanvasEffects: () => ({ onHover: () => undefined, onClick: () => undefined }),
  useAgentHighlightMap: () => new Map(),
  focusWorldBox: () => undefined,
}));

const mockList = vi.hoisted(() => ({
  state: { contentLength: 2000, scroll: 1500, scrollLength: 500, isAtEnd: true },
  scrollToEnd: vi.fn(),
  scrollToItem: vi.fn(),
  maintain: [] as unknown[],
}));

vi.mock("@legendapp/list/react", async () => {
  const React = await import("react");
  const LegendList = (props: {
    data: Array<{ id: string }>;
    keyExtractor: (item: { id: string }) => string;
    renderItem: (args: { item: { id: string } }) => ReactNode;
    ListFooterComponent?: ReactNode | (() => ReactNode);
    className?: string;
    maintainScrollAtEnd?: boolean | MaintainScrollAtEndOptions;
    onScroll?: () => void;
    ref?: Ref<LegendListRef>;
  }) => {
    const node = React.useRef<HTMLDivElement>(null);
    mockList.maintain.push(props.maintainScrollAtEnd);
    React.useImperativeHandle(
      props.ref,
      () =>
        ({
          getState: () => ({ ...mockList.state }),
          getScrollableNode: () => node.current,
          scrollToEnd: mockList.scrollToEnd,
          scrollToItem: mockList.scrollToItem,
        }) as unknown as LegendListRef,
    );
    return (
      <div
        ref={node}
        data-testid="legend-list"
        data-maintain-scroll-at-end={props.maintainScrollAtEnd ? "enabled" : undefined}
        className={props.className}
        onScroll={props.onScroll}
      >
        {props.data.map((item) => (
          <div key={props.keyExtractor(item)} data-row-id={item.id}>
            {props.renderItem({ item })}
          </div>
        ))}
        {typeof props.ListFooterComponent === "function"
          ? props.ListFooterComponent()
          : props.ListFooterComponent}
      </div>
    );
  };
  return { LegendList };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useEditorStore.getState().loadModel(buildSampleHouse());
});

beforeEach(() => {
  useExperienceStore.setState({ mode: "architect" });
  mockList.state = { contentLength: 2000, scroll: 1500, scrollLength: 500, isAtEnd: true };
  mockList.scrollToEnd.mockClear();
  mockList.scrollToItem.mockClear();
  mockList.maintain.length = 0;
  HTMLElement.prototype.hasPointerCapture = () => false;
  HTMLElement.prototype.setPointerCapture = () => undefined;
  HTMLElement.prototype.releasePointerCapture = () => undefined;
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
      onchange: null,
    })),
  );
});

function renderTimeline(ui: ReactNode) {
  return render(<TooltipProvider delayDuration={0}>{ui}</TooltipProvider>);
}

describe("MessagesTimeline", () => {
  it("renders grouped work, revert, and no coding vocabulary", () => {
    const view = projectThread(bedroomTurnEvents());
    renderTimeline(<MessagesTimeline rows={view.rows} onRevertTurn={vi.fn()} />);
    expect(screen.getByText("Worked for 12 sec")).toBeTruthy();
    fireEvent.click(screen.getByText("Worked for 12 sec"));
    expect(screen.getByText("Made 1 change · 1 look")).toBeTruthy();
    // Thinking stays out of finished work, just as it does while running.
    expect(screen.queryByText("Keep the kitchen on the south wall.")).toBeNull();
    expect(screen.getByRole("button", { name: EDIT_FROM_HERE })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\bdiff\b|\bterminal\b|\bworktree\b|\brepo\b|\btool call\b|\bJSON\b/i);
  });

  it("says what changed once, on the Worked-for header, and keeps copy and the time on the footer until the answer is pointed at", () => {
    const view = projectThread(bedroomTurnEvents());
    renderTimeline(<MessagesTimeline rows={view.rows} />);
    const header = document.querySelector("[data-timeline-kind='worked-summary']")!;
    expect(header.textContent).toMatch(/Worked for 12 sec\s*· \d+ changes? on the plan/);
    // one line about the plan's changes in the whole turn, not two
    expect(document.body.textContent!.match(/changes? on the plan/g)).toHaveLength(1);
    const footer = document.querySelector("[data-timeline-kind='turn-footer']")!;
    expect(footer.textContent).not.toMatch(/on the plan/);
    expect(footer.querySelector("[data-turn-meta]")).toBeTruthy();
    expect(footer.getAttribute("data-pointed")).toBeNull();
    fireEvent.pointerEnter(document.querySelector("[data-timeline-kind='assistant']")!);
    expect(footer.getAttribute("data-pointed")).toBe("true");
    fireEvent.pointerLeave(document.querySelector("[data-timeline-kind='assistant']")!);
    expect(footer.getAttribute("data-pointed")).toBeNull();
  });

  it("keeps Copy in sight under an answer, with the plan check as one line that opens", () => {
    const rows: TimelineRow[] = [
      ...projectThread(bedroomTurnEvents()).rows,
    ];
    const withCheck: TimelineRow[] = [
      ...rows.filter((row) => row.kind !== "turn-footer"),
      { kind: "plan-check", id: "plan-check:t", turnId: "tu_bedroom" as TurnId, text: "Still open: 7 need a fix and 6 are worth a look. Most common: Wall too thin (4)." },
      ...rows.filter((row) => row.kind === "turn-footer"),
    ];
    renderTimeline(<MessagesTimeline rows={withCheck} />);
    const footer = document.querySelector("[data-timeline-kind='turn-footer']")!;
    // Copy is a button in the footer at rest, not something the pointer has to find
    const copy = footer.querySelector("button[aria-label='Copy to clipboard']")!;
    expect(copy).toBeTruthy();
    expect(copy.closest("[data-turn-meta]")).toBeNull();
    // the touch screen's one menu is there too, with its name
    expect(footer.querySelector("button[aria-label='Message actions']")).toBeTruthy();
    const check = document.querySelector("[data-timeline-kind='plan-check']")!;
    expect(check.textContent).toBe("Plan check · 7 need a fix · 6 worth a look");
    expect(check.querySelector("p")).toBeNull();
    fireEvent.click(check.querySelector("button")!);
    expect(check.querySelector("p")?.textContent).toMatch(/Still open/);
  });

  it("calls revert from the user message", () => {
    const onRevertTurn = vi.fn();
    const view = projectThread(bedroomTurnEvents());
    renderTimeline(<MessagesTimeline rows={view.rows} onRevertTurn={onRevertTurn} />);
    const revert = screen.getByRole("button", { name: EDIT_FROM_HERE });
    expect(revert.closest("[data-timeline-kind='user']")).toBeTruthy();
    fireEvent.click(revert);
    expect(onRevertTurn).toHaveBeenCalledWith("tu_bedroom");
  });

  it("renders a selection mention as a chip, not the raw id", () => {
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_chip", providerTurn: { provider: "codex", id: "c_chip" }, atMs: 1 },
      {
        type: "item.started",
        threadId: "th_test",
        turnId: "tu_chip",
        atMs: 2,
        item: {
          type: "userMessage",
          id: "user_chip",
          parts: [
            {
              type: "text",
              text: "@1 Device selected (eldev_3556c9758e)\nwhat is this for?",
            },
          ],
        },
      },
    ]);
    renderTimeline(<MessagesTimeline rows={view.rows} />);
    const chip = document.querySelector("[data-mention-chip]");
    expect(chip?.textContent).toBe("Device");
    expect(screen.getByText("what is this for?")).toBeTruthy();
    expect(document.body.textContent).not.toContain("eldev_3556c9758e");
  });

  it("opens a sent picture in the centered preview", () => {
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_pic", providerTurn: { provider: "codex", id: "c_pic" }, atMs: 1 },
      {
        type: "item.started",
        threadId: "th_test",
        turnId: "tu_pic",
        atMs: 2,
        item: {
          type: "userMessage",
          id: "user_pic",
          parts: [
            {
              type: "image",
              dataUrl: "data:image/png;base64,abc",
              name: "site photo",
              mime: "image/png",
              bytes: 12,
            },
            { type: "text", text: "Here is the site" },
          ],
        },
      },
    ]);
    renderTimeline(
      <ImagePreviewProvider>
        <MessagesTimeline rows={view.rows} />
      </ImagePreviewProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "View site photo" }));
    expect(document.querySelector("[data-hearth-picture-preview]")).toBeTruthy();
    expect(screen.getByRole("region", { name: "site photo, zoomable picture" })).toBeTruthy();
  });
});

function scrollMode(): string | null {
  return document.querySelector("[data-timeline]")?.getAttribute("data-scroll-mode") ?? null;
}

async function nextFrames(count = 2) {
  for (let index = 0; index < count; index += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
  }
}

function makeScrollable(node: HTMLElement) {
  Object.defineProperty(node, "scrollHeight", { configurable: true, value: 2000 });
  Object.defineProperty(node, "clientHeight", { configurable: true, value: 500 });
}

describe("MessagesTimeline live follow", () => {
  it("stays on the live edge when growing content lands the view off the end", async () => {
    renderTimeline(<MessagesTimeline rows={projectThread(liveWorkingEvents()).rows} />);
    await nextFrames();
    // A streamed paragraph grew the list before the follow scroll caught up.
    mockList.state = { contentLength: 2400, scroll: 1500, scrollLength: 500, isAtEnd: false };
    fireEvent.scroll(screen.getByTestId("legend-list"));
    expect(scrollMode()).toBe("following-end");
    expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
  });

  it("keeps the end pinned when the composer or window resizes", () => {
    renderTimeline(<MessagesTimeline rows={projectThread(liveWorkingEvents()).rows} />);
    const options = mockList.maintain.at(-1) as MaintainScrollAtEndOptions;
    expect(options.on).toMatchObject({ dataChange: true, itemLayout: true, layout: true });
  });

  it("stops following on an upward wheel, offers the way back, and resumes from it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    renderTimeline(<MessagesTimeline rows={projectThread(liveWorkingEvents()).rows} />);
    const list = screen.getByTestId("legend-list");
    makeScrollable(list);
    await nextFrames();
    fireEvent.wheel(list, { deltaY: -120 });
    expect(scrollMode()).toBe("free-scrolling");
    expect(list.getAttribute("data-maintain-scroll-at-end")).toBeNull();
    // Any follow scroll still queued in the list is dropped.
    expect(mockList.scrollToItem).toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    const jump = screen.getByRole("button", { name: "Jump to latest" });
    fireEvent.click(jump);
    expect(scrollMode()).toBe("following-end");
    await nextFrames(1);
    expect(mockList.scrollToEnd).toHaveBeenCalled();
  });

  it("re-arms when the person scrolls back down to the end", async () => {
    renderTimeline(<MessagesTimeline rows={projectThread(liveWorkingEvents()).rows} />);
    const list = screen.getByTestId("legend-list");
    makeScrollable(list);
    await nextFrames();
    fireEvent.wheel(list, { deltaY: -120 });
    expect(scrollMode()).toBe("free-scrolling");
    mockList.state = { contentLength: 2000, scroll: 1500, scrollLength: 500, isAtEnd: true };
    fireEvent.scroll(list);
    expect(scrollMode()).toBe("following-end");
  });

  it("brings the live edge back when a message is sent from history", async () => {
    const first = projectThread(bedroomTurnEvents()).rows;
    const view = renderTimeline(<MessagesTimeline rows={first} />);
    const list = screen.getByTestId("legend-list");
    makeScrollable(list);
    await nextFrames();
    fireEvent.wheel(list, { deltaY: -120 });
    expect(scrollMode()).toBe("free-scrolling");
    const next = [...first, ...projectThread(liveWorkingEvents()).rows];
    view.rerender(
      <TooltipProvider delayDuration={0}>
        <MessagesTimeline rows={next} />
      </TooltipProvider>,
    );
    expect(scrollMode()).toBe("following-end");
    await nextFrames(1);
    expect(mockList.scrollToEnd).toHaveBeenCalled();
  });

  it("follows the end again the moment the person sends", async () => {
    renderTimeline(<MessagesTimeline rows={projectThread(bedroomTurnEvents()).rows} />);
    const list = screen.getByTestId("legend-list");
    makeScrollable(list);
    await nextFrames();
    fireEvent.wheel(list, { deltaY: -120 });
    expect(scrollMode()).toBe("free-scrolling");
    act(() => followTimelineEnd());
    expect(scrollMode()).toBe("following-end");
    await nextFrames(1);
    expect(mockList.scrollToEnd).toHaveBeenCalled();
  });

  it("does not yank a reader back when a turn nobody typed starts", async () => {
    const first = projectThread(bedroomTurnEvents()).rows;
    const view = renderTimeline(<MessagesTimeline rows={first} />);
    const list = screen.getByTestId("legend-list");
    makeScrollable(list);
    await nextFrames();
    fireEvent.wheel(list, { deltaY: -120 });
    const followUp = projectThread(liveWorkingEvents()).rows.filter((row) => row.kind !== "user");
    view.rerender(
      <TooltipProvider delayDuration={0}>
        <MessagesTimeline rows={[...first, ...followUp]} />
      </TooltipProvider>,
    );
    await nextFrames(1);
    expect(scrollMode()).toBe("free-scrolling");
    expect(mockList.scrollToEnd).not.toHaveBeenCalled();
  });
});

describe("MessagesTimeline contained work", () => {
  it("opens a group's steps in their own bounded scroll box", () => {
    renderTimeline(<MessagesTimeline rows={projectThread(bedroomTurnEvents()).rows} />);
    fireEvent.click(screen.getByText("Worked for 12 sec"));
    expect(screen.queryByRole("region", { name: "Steps" })).toBeNull();
    fireEvent.click(screen.getByText("Made 1 change · 1 look"));
    const box = screen.getByRole("region", { name: "Steps" });
    expect(box.className).toContain("max-h-[min(12.25rem,40dvh)]");
    expect(box.className).toContain("overflow-y-auto");
    expect(box.querySelectorAll("[data-tool-line]").length).toBeGreaterThan(0);
  });

  it("keeps nothing of a closed fold or group in the page", () => {
    renderTimeline(<MessagesTimeline rows={projectThread(bedroomTurnEvents()).rows} />);
    expect(document.querySelector("[data-work-history]")).toBeNull();
    expect(document.querySelector("[data-tool-line]")).toBeNull();
    fireEvent.click(screen.getByText("Worked for 12 sec"));
    expect(document.querySelector("[data-work-history]")).toBeTruthy();
    fireEvent.click(screen.getByText("Worked for 12 sec"));
    expect(document.querySelector("[data-work-history]")).toBeNull();
  });
});

describe("MessagesTimeline in Simple mode", () => {
  it("shows one plain progress line for a turn at work", () => {
    useExperienceStore.setState({ mode: "beginner" });
    renderTimeline(<MessagesTimeline rows={projectThread(liveRepeatedLooksEvents()).rows} />);
    expect(document.querySelectorAll("[data-timeline-kind='progress']")).toHaveLength(1);
    expect(document.querySelector("[data-timeline-kind='work-group']")).toBeNull();
    expect(document.querySelector("[data-timeline-kind='working']")).toBeNull();
    expect(screen.queryByRole("button", { name: /Show what changed/ })).toBeNull();
  });

  it("shows a finished turn as the conversation and what changed", () => {
    useExperienceStore.setState({ mode: "beginner" });
    renderTimeline(<MessagesTimeline rows={projectThread(bedroomTurnEvents()).rows} onRevertTurn={vi.fn()} />);
    expect(screen.queryByText("Worked for 12 sec")).toBeNull();
    expect(screen.getByText("1 change on the plan")).toBeTruthy();
    expect(screen.getByRole("button", { name: EDIT_FROM_HERE })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\bdiff\b|\bterminal\b|\bworktree\b|\brepo\b|\btool\b|\bcommand\b|\bfile\b/i);
  });
});

describe("MessagesTimeline busy AI notice", () => {
  const busy: TimelineRow[] = [
    { kind: "error", id: "error:tu_1", turnId: "tu_1" as TurnId, message: "Server overloaded", code: "server_overloaded", willRetry: false },
  ];

  it("offers another AI in Architect", () => {
    renderTimeline(
      <MessagesTimeline rows={busy} onRetry={vi.fn()} onSwitchCapacity={vi.fn()} capacitySwitch={{ id: "terra", displayName: "GPT Terra" }} />,
    );
    expect(screen.getByRole("button", { name: "Switch to GPT Terra" })).toBeTruthy();
  });

  it("only offers to try again in Simple", () => {
    useExperienceStore.setState({ mode: "beginner" });
    renderTimeline(
      <MessagesTimeline rows={busy} onRetry={vi.fn()} onSwitchCapacity={vi.fn()} capacitySwitch={{ id: "terra", displayName: "GPT Terra" }} />,
    );
    expect(screen.queryByText(/GPT Terra/)).toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});

describe("MessagesTimeline long messages", () => {
  it("clips a long message until the person opens it", () => {
    const long = Array.from({ length: 14 }, (_, index) => `Line ${index + 1} of the brief`).join("\n");
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_long", providerTurn: { provider: "codex", id: "c_long" }, atMs: 1 },
      {
        type: "item.started",
        threadId: "th_test",
        turnId: "tu_long",
        atMs: 2,
        item: { type: "userMessage", id: "user_long", parts: [{ type: "text", text: long }] },
      },
    ]);
    renderTimeline(<MessagesTimeline rows={view.rows} />);
    expect(document.querySelector("[data-user-message-collapsed]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show full message" }));
    expect(document.querySelector("[data-user-message-collapsed]")).toBeNull();
    expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
  });
});
