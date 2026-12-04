import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TimelineRowView, type TimelineRowHandlers } from "./rows";
import { stepDetail } from "./step-detail";
import { toToolRow } from "./tool-label";
import type { TimelineRow, ToolRow } from "./types";
import { TestDisclosure } from "./test-disclosure";

const added: ToolRow = {
  id: "tool-add-1",
  callId: "call-add-1",
  tool: "plumbing_add_fixture",
  args: {},
  label: "Added Toilet · Main bath",
  status: "done",
  ids: ["fx_1"],
  look: false,
  mutates: true,
  result: {
    ok: true,
    text: "Added Toilet · Main bath",
    effect: { addedIds: ["fx_1"] },
    changes: { added: ["Toilet · Main bath"], changed: ["Main bath"] },
    issues: { errors: 1, warnings: 0, sample: ["Toilet too close to the wall"] },
  },
};

const looked: ToolRow = {
  id: "tool-look-1",
  callId: "call-look-1",
  tool: "editor_select",
  args: {},
  label: "Showing it on the plan",
  status: "done",
  ids: [],
  look: true,
  mutates: false,
  result: { ok: true, text: "Showing it on the plan" },
};

function group(tools: ToolRow[]): TimelineRow {
  return {
    kind: "work-group",
    id: "work-group:tu_1:tool-add-1",
    turnId: "tu_1",
    tools,
    collapsed: false,
    summary: "Made 1 change",
    changeCount: 1,
    lookCount: 1,
  };
}

afterEach(() => {
  cleanup();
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

describe("what a step did", () => {
  it("lists what else the step changed, then the plan check it came back with", () => {
    expect(stepDetail(added)).toEqual([
      { lead: "Changed", text: "Main bath" },
      { lead: "Plan check", text: "1 needs a fix" },
      { lead: "", text: "Toilet too close to the wall" },
    ]);
  });

  it("does not repeat the label, and says what a plan check found", () => {
    expect(stepDetail({ ...added, result: { ...added.result!, changes: { added: ["Toilet · Main bath"] }, issues: undefined } })).toEqual([]);
    const check = toToolRow({
      id: "it_check",
      callId: "call_check",
      tool: "house_validate",
      args: {},
      status: "failed",
      result: {
        ok: false,
        text: "Checked the plan · 2 need a fix",
        issues: { errors: 2, warnings: 0, sample: ["Door blocked", "Room without a way out"] },
      },
    });
    // Finding problems is what a check is for; it did not fail.
    expect(check.status).toBe("done");
    expect(check.label).toBe("Checked the plan · 2 need a fix");
    expect(stepDetail(check)).toEqual([
      { lead: "Plan check", text: "Door blocked" },
      { lead: "", text: "Room without a way out" },
    ]);
  });

  it("keeps a change that failed failed, findings or not", () => {
    const moved = toToolRow({
      id: "it_move",
      callId: "call_move",
      tool: "house_move_elements",
      args: { ids: ["fx_1"], dxMm: 0, dyMm: 0 },
      status: "failed",
      result: { ok: false, text: "That move did not alter the house", issues: { errors: 1, warnings: 0, sample: ["Door blocked"] } },
    });
    expect(moved.status).toBe("failed");
    expect(moved.label).not.toContain("did not alter");
  });

  it("shows nothing more for a failed step, whose own words are for the design partner", () => {
    expect(stepDetail({ ...added, status: "failed", result: { ok: false, text: "Give offsetMm or roomId" } })).toEqual([]);
  });

  it("opens a step on click, highlights it on the plan, and leaves plain looks as they were", () => {
    const onClickIds = vi.fn();
    const handlers: TimelineRowHandlers = { onClickIds };
    render(
      <TestDisclosure>
        <TimelineRowView row={group([added, looked])} handlers={handlers} />
      </TestDisclosure>,
    );
    expect(screen.queryByText("Toilet too close to the wall")).toBeNull();
    const step = screen.getByRole("button", { name: /Added Toilet · Main bath/ });
    expect(step.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(step);
    expect(step.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Toilet too close to the wall")).toBeTruthy();
    expect(screen.getByText("Main bath")).toBeTruthy();
    expect(onClickIds).toHaveBeenCalledWith(["fx_1"]);

    // A look with nothing more to say stays a plain line.
    expect(screen.getByText("Showing it on the plan").closest("button")).toBeNull();

    fireEvent.click(step);
    expect(screen.queryByText("Toilet too close to the wall")).toBeNull();
    expect(onClickIds).toHaveBeenCalledTimes(1);
  });

  it("opens a long label in full", () => {
    const long: ToolRow = {
      ...looked,
      id: "tool-long-1",
      label: "Framed the structure: 7 headers sized over wide openings, 2 posts under the beam",
    };
    render(
      <TestDisclosure>
        <TimelineRowView row={group([long])} handlers={{}} />
      </TestDisclosure>,
    );
    const step = screen.getByRole("button", { name: /Framed the structure/ });
    fireEvent.click(step);
    expect(step.getAttribute("aria-expanded")).toBe("true");
    expect(step.querySelector(".truncate")).toBeNull();
  });
});
