import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImagePreviewProvider } from "@/editor/chat/image/ExpandedImagePreview";
import { TimelineRowView, type TimelineRowHandlers } from "./rows";
import type { TimelineRow, ToolRow } from "./types";
import type { ViewScreenshot } from "@/agent/tools/capture";
import { TestDisclosure } from "./test-disclosure";

const shot: ViewScreenshot = {
  kind: "screenshot",
  image: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
  mime: "image/jpeg",
  name: "Plan picture",
  view: "plan",
  width: 320,
  height: 200,
  label: "Plan picture",
};

const tool: ToolRow = {
  id: "tool-shot-1",
  callId: "call-shot-1",
  tool: "editor_capture_plan",
  args: { all: true },
  label: "Saved a picture of the plan",
  status: "done",
  ids: [],
  look: true,
  mutates: false,
  result: { ok: true, text: "Saved a picture of the plan.", data: { screenshot: shot } },
};

const row: TimelineRow = {
  kind: "work-group",
  id: "work-group:tu_1:tool-shot-1",
  turnId: "tu_1",
  tools: [tool],
  collapsed: false,
  summary: "Looked at the plan",
  changeCount: 0,
  lookCount: 1,
};

function handlers(): TimelineRowHandlers {
  return {};
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

describe("tool picture rows", () => {
  it("reveals a small picture on click and opens the preview from it", () => {
    render(
      <ImagePreviewProvider>
        <TestDisclosure>
          <TimelineRowView row={row} handlers={handlers()} />
        </TestDisclosure>
      </ImagePreviewProvider>,
    );
    expect(screen.getByText("Saved a picture of the plan")).toBeTruthy();
    expect(screen.queryByAltText("Plan picture")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Saved a picture of the plan/ }));
    const thumb = screen.getByAltText("Plan picture");
    expect(thumb.getAttribute("src")).toBe(shot.image);

    fireEvent.click(thumb.closest("button")!);
    expect(screen.getByText("Picture preview. Click a spot to zoom in, click again to return.")).toBeTruthy();
  });

  it("renders like any other tool row when there is no picture", () => {
    const plain: TimelineRow = {
      ...row,
      id: "work-group:tu_1:tool-plain",
      tools: [{ ...tool, id: "tool-plain", result: { ok: true, text: "Showing it on the plan" } }],
    };
    render(
      <ImagePreviewProvider>
        <TimelineRowView row={plain} handlers={handlers()} />
      </ImagePreviewProvider>,
    );
    expect(screen.queryByAltText("Plan picture")).toBeNull();
  });

  it("keeps a picture closed in another turn that reuses the same step id", () => {
    const again: TimelineRow = { ...row, id: "work-group:tu_2:tool-shot-1", turnId: "tu_2" };
    render(
      <ImagePreviewProvider>
        <TestDisclosure>
          <TimelineRowView row={row} handlers={handlers()} />
          <TimelineRowView row={again} handlers={handlers()} />
        </TestDisclosure>
      </ImagePreviewProvider>,
    );
    const [first] = screen.getAllByRole("button", { name: /Saved a picture of the plan/ });
    fireEvent.click(first!);
    expect(screen.getAllByAltText("Plan picture")).toHaveLength(1);
  });
});

