import { cleanup, fireEvent, render, act } from "@testing-library/react";
import { memo, useEffect, useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentClient } from "@/agent/client/agent-client";
import { createMemoryLog } from "@/agent/client/thread-log";
import { ThreadSession } from "@/agent/client/thread-session";
import { useThreadStream } from "@/agent/client/use-thread";
import { streamingAssistantEvents } from "@/editor/chat/timeline/fixtures";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CanvasPanel } from "@/editor/shell/CanvasPanel";

vi.mock("@/editor/canvas/CenterPane", () => ({
  CenterPane: function CenterPaneMock() {
    centerPaneRenders += 1;
    return <div data-testid="center-pane">Plan</div>;
  },
}));

let centerPaneRenders = 0;

afterEach(() => {
  cleanup();
  centerPaneRenders = 0;
});

function mockClient(): AgentClient {
  return new AgentClient({
    socketFactory: () => ({
      readyState: 1,
      send() {},
      close() {},
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
    }),
    heartbeatMs: 0,
    sleep: async () => undefined,
  });
}

function sessionFor(threadId: string): ThreadSession {
  return new ThreadSession({
    threadId,
    client: mockClient(),
    log: createMemoryLog(`house-${threadId}`),
    getSettings: () => ({ model: "gpt-5.6-luna", effort: "medium" }),
    getDeveloperInstructions: () => "Be brief.",
    getHouseContext: () => "house",
  });
}

describe("stream isolation", () => {
  it("does not re-render a memoized sibling when a token delta arrives", async () => {
    const session = sessionFor("th_test");
    for (const event of streamingAssistantEvents().slice(0, -1)) session.pushEvent(event);

    const renders = { chrome: 0, canvas: 0, stream: 0 };

    const CanvasProbe = memo(function CanvasProbe() {
      renders.canvas += 1;
      return <div data-testid="canvas-probe" />;
    });

    function StreamProbe() {
      const stream = useThreadStream(session);
      renders.stream += 1;
      const last = stream.events.at(-1);
      const text = last && last.type === "item.delta" ? last.delta : "";
      return <div data-testid="stream-probe">{text}</div>;
    }

    function ChromeShell({ children }: { children: ReactNode }) {
      const [, bump] = useState(0);
      useEffect(() => session.subscribeMeta(() => bump((n) => n + 1)), []);
      renders.chrome += 1;
      return <div data-testid="chrome">{children}</div>;
    }

    render(
      <ChromeShell>
        <CanvasProbe />
        <StreamProbe />
      </ChromeShell>,
    );

    const chromeAfterMount = renders.chrome;
    const canvasAfterMount = renders.canvas;
    const streamAfterMount = renders.stream;

    act(() => {
      session.pushEvent({
        type: "item.delta",
        threadId: "th_test",
        turnId: "tu_stream",
        itemId: "asst_s",
        stream: "text",
        delta: " extra",
      });
    });

    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });

    expect(renders.chrome).toBe(chromeAfterMount);
    expect(renders.canvas).toBe(canvasAfterMount);
    expect(renders.stream).toBeGreaterThan(streamAfterMount);
  });

  it("does not re-render CanvasPanel when an unrelated parent re-renders", () => {
    function Parent() {
      const [tick, setTick] = useState(0);
      return (
        <TooltipProvider>
          <button type="button" onClick={() => setTick((n) => n + 1)}>
            bump {tick}
          </button>
          <CanvasPanel narrow={false} turnInProgress={false} />
        </TooltipProvider>
      );
    }

    render(<Parent />);
    const afterMount = centerPaneRenders;
    fireEvent.click(document.querySelector("button")!);
    fireEvent.click(document.querySelector("button")!);
    expect(centerPaneRenders).toBe(afterMount);
  });
});
