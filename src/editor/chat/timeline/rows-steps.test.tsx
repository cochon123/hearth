import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnId } from "@/agent/contracts";
import { TimelineRowView } from "./rows";
import { TestDisclosure } from "./test-disclosure";
import type { TimelineRow, ToolRow } from "./types";

const turnId = "tu_steps" as TurnId;
const ROW_PX = 24;

function step(index: number, overrides: Partial<ToolRow> = {}): ToolRow {
  return {
    id: `tool_${index}`,
    callId: `call_${index}`,
    tool: "house_update_element",
    args: {},
    label: `Changed step ${index}`,
    status: "done",
    ids: [],
    look: false,
    mutates: true,
    result: { ok: true, text: `Changed step ${index}` },
    ...overrides,
  };
}

function steps(count: number): ToolRow[] {
  return Array.from({ length: count }, (_, index) => step(index + 1));
}

function liveRow(tools: ToolRow[]): TimelineRow {
  return {
    kind: "tool-live",
    id: "live-activity-row",
    turnId,
    tool: tools.at(-1)!,
    tools,
    groupId: `live-work-group:${turnId}:tool_1`,
    active: true,
  };
}

function stepsBox(): HTMLElement {
  return screen.getByRole("region", { name: "Steps" });
}

/** jsdom lays nothing out: the box is as tall as its rows, and shows ten of them. */
function measureLikeABrowser(box: HTMLElement) {
  Object.defineProperty(box, "scrollHeight", {
    configurable: true,
    get: () => box.querySelectorAll("[data-tool-line]").length * ROW_PX,
  });
  Object.defineProperty(box, "clientHeight", { configurable: true, value: ROW_PX * 10 });
}

beforeEach(() => {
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the box of opened steps", () => {
  it("keeps a long list to eight rows that scroll inside it", () => {
    const row: TimelineRow = {
      kind: "work-group",
      id: `work-group:${turnId}:tool_1`,
      turnId,
      tools: steps(251),
      collapsed: false,
      summary: "Made 251 changes",
      changeCount: 251,
      lookCount: 0,
    };
    render(
      <TestDisclosure>
        <TimelineRowView row={row} handlers={{}} />
      </TestDisclosure>,
    );
    const box = stepsBox();
    expect(box.className).toContain("max-h-[min(12.25rem,40dvh)]");
    expect(box.className).toContain("overflow-y-auto");
    expect(box.className).toContain("[scrollbar-width:none]");
    expect(box.querySelectorAll("[data-tool-line]")).toHaveLength(251);
  });

  it("follows the newest step while the turn runs", () => {
    const view = render(
      <TestDisclosure>
        <TimelineRowView row={liveRow(steps(4))} handlers={{}} />
      </TestDisclosure>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Show what changed/ }));
    const box = stepsBox();
    measureLikeABrowser(box);

    view.rerender(
      <TestDisclosure>
        <TimelineRowView row={liveRow(steps(12))} handlers={{}} />
      </TestDisclosure>,
    );
    expect(box.scrollTop).toBe(12 * ROW_PX);

    view.rerender(
      <TestDisclosure>
        <TimelineRowView row={liveRow(steps(13))} handlers={{}} />
      </TestDisclosure>,
    );
    expect(box.scrollTop).toBe(13 * ROW_PX);
  });

  it("stays where the person scrolled up to while new steps land", () => {
    const view = render(
      <TestDisclosure>
        <TimelineRowView row={liveRow(steps(4))} handlers={{}} />
      </TestDisclosure>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Show what changed/ }));
    const box = stepsBox();
    measureLikeABrowser(box);
    view.rerender(
      <TestDisclosure>
        <TimelineRowView row={liveRow(steps(20))} handlers={{}} />
      </TestDisclosure>,
    );
    expect(box.scrollTop).toBe(20 * ROW_PX);

    box.scrollTop = 2 * ROW_PX;
    fireEvent.scroll(box);
    view.rerender(
      <TestDisclosure>
        <TimelineRowView row={liveRow(steps(21))} handlers={{}} />
      </TestDisclosure>,
    );
    expect(box.scrollTop).toBe(2 * ROW_PX);
  });
});
