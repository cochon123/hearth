import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnId } from "@/agent/contracts";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useExperienceStore } from "@/editor/experience/store";
import { MessagesTimeline } from "./MessagesTimeline";
import type { TimelineRow } from "./types";

const renders = vi.hoisted(() => new Map<string, number>());

vi.mock("@/editor/canvas/agent-effects", () => ({
  useCanvasEffects: () => ({ onHover: () => undefined, onClick: () => undefined }),
}));

vi.mock("@/editor/chat/markdown/ChatMarkdown", () => ({
  ChatMarkdown: ({ text }: { text: string }) => {
    renders.set(text, (renders.get(text) ?? 0) + 1);
    return <p>{text}</p>;
  },
}));

vi.mock("@legendapp/list/react", () => ({
  LegendList: (props: {
    data: Array<{ id: string }>;
    keyExtractor: (item: { id: string }) => string;
    renderItem: (args: { item: { id: string } }) => ReactNode;
  }) => (
    <div>
      {props.data.map((item) => (
        <div key={props.keyExtractor(item)}>{props.renderItem({ item })}</div>
      ))}
    </div>
  ),
}));

beforeEach(() => {
  renders.clear();
  useExperienceStore.setState({ mode: "architect" });
  vi.stubGlobal("matchMedia", vi.fn().mockImplementation(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const turn = "tu_1" as TurnId;

function rows(streamed: string): TimelineRow[] {
  return [earlier, { kind: "assistant", id: "assistant:tu_1:b", turnId: turn, itemId: "b" as never, text: streamed, streaming: true }];
}
const earlier: TimelineRow = { kind: "assistant", id: "assistant:tu_1:a", turnId: turn, itemId: "a" as never, text: "Earlier reply", streaming: false };

describe("MessagesTimeline rendering cost", () => {
  it("re-renders only the message that grew, even with new callbacks and targets every frame", () => {
    const view = render(
      <TooltipProvider>
        <MessagesTimeline rows={rows("Adding")} onRetry={() => undefined} onAnswer={() => undefined} onSwitchCapacity={() => undefined} capacitySwitch={{ id: "spare", displayName: "Spare model" }} />
      </TooltipProvider>,
    );
    const before = renders.get("Earlier reply");
    for (const text of ["Adding a", "Adding a bedroom", "Adding a bedroom now"]) {
      view.rerender(
        <TooltipProvider>
          <MessagesTimeline rows={rows(text)} onRetry={() => undefined} onAnswer={() => undefined} onSwitchCapacity={() => undefined} capacitySwitch={{ id: "spare", displayName: "Spare model" }} />
        </TooltipProvider>,
      );
    }
    expect(renders.get("Earlier reply")).toBe(before);
    expect(renders.get("Adding a bedroom now")).toBe(1);
  });
});
