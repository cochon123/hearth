import "@/editor/studio-ready.fixtures";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FindingsSummary } from "./FindingsSummary";
import { PlanCheck } from "./PlanCheck";
import { flushEditorDeriveForTests, useEditorStore } from "@/editor/store";
import { defineIssue } from "@/core/validation";
import { createEmptyHouse } from "@/core/samples/empty";
import { approvedHouse, checkedHouse, placedHouse } from "@/core/readiness/test-house";
import { ASK_ABOUT_FINDINGS_EVENT } from "@/editor/panels/ask-findings";
import type { AgentEvent } from "@/agent/contracts";
import { noteWorkingCheck, useWorkingChecks } from "@/agent/client/working-check";
import { LayoutProvider } from "@/shell/LayoutProvider";
import { architectLayout } from "@/shell/layouts/architect";
import { simpleLayout } from "@/shell/layouts/simple";

/** Each part in the layout that places it: the Plan check in Architect, the Findings summary in Simple. */
const inArchitect = (node: ReactNode) => <LayoutProvider layout={architectLayout}>{node}</LayoutProvider>;
const inSimple = (node: ReactNode) => <LayoutProvider layout={simpleLayout}>{node}</LayoutProvider>;

describe("the plan check and the findings summary", () => {
  beforeEach(() => {
    class ResizeObserverMock {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    const house = createEmptyHouse();
    useEditorStore.getState().loadModel(house);
    useEditorStore.setState({
      issues: [
        defineIssue({
          code: "electrical.gfci.missing",
          systemId: "electrical",
          severity: "error",
          message: "Kitchen outlet is not GFCI-protected.",
          elementIds: ["rec_1"],
          levelId: house.levels[0]!.id,
        }),
        defineIssue({
          code: "electrical.gfci.missing",
          systemId: "electrical",
          severity: "error",
          message: "Bath outlet is not GFCI-protected.",
          elementIds: ["rec_2"],
          levelId: house.levels[0]!.id,
        }),
        defineIssue({
          code: "hvac.duct.long",
          systemId: "hvac",
          severity: "info",
          message: "A duct run is quite long.",
          elementIds: ["duct_1"],
          levelId: house.levels[0]!.id,
        }),
        defineIssue({
          code: "hvac.register.unconnected",
          systemId: "hvac",
          severity: "warning",
          message: "A register is not on a duct.",
          elementIds: ["reg_1"],
          levelId: house.levels[0]!.id,
          fix: {
            type: "architecture.addWall",
            payload: { id: "w_fix", levelId: house.levels[0]!.id, a: { x: 0, y: 0 }, b: { x: 1200, y: 0 } },
          },
          fixLabel: "Connect it",
        }),
      ],
      issuesExpanded: true,
      dismissedIssueKeys: [],
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("groups related findings and uses plain language", () => {
    render(inArchitect(<PlanCheck />));
    expect(screen.getByText("Plan check")).toBeTruthy();
    expect(screen.getByText(/outlets that should be gfci-protected/i)).toBeTruthy();
    expect(screen.getByText("Need a fix")).toBeTruthy();
    expect(screen.queryByText(/^error$/i)).toBeNull();
    expect(screen.getAllByText("Ask to fix").length).toBeGreaterThan(0);
  });

  it("hides notes for the session without dropping blocking findings", () => {
    render(inArchitect(<PlanCheck />));
    const noteRow = document.querySelector('[data-hearth-finding-group="hvac.duct.long"]');
    expect(noteRow).toBeTruthy();
    fireEvent.click(within(noteRow as HTMLElement).getByText("Hide for now"));
    expect(document.querySelector('[data-hearth-finding-group="hvac.duct.long"]')).toBeNull();
    expect(screen.getByText(/outlets that should be gfci-protected/i)).toBeTruthy();
  });

  it("calls warnings worth a look, not notes, in the bulk action", () => {
    render(inArchitect(<PlanCheck />));
    fireEvent.click(screen.getByRole("button", { name: "Worth a look" }));
    expect(screen.getByRole("button", { name: /fix what's worth a look/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /fix these notes/i })).toBeNull();
  });

  it("waits for the plan check to refresh before calling a fix failed", async () => {
    render(inArchitect(<PlanCheck />));
    fireEvent.click(screen.getByText("Connect it"));
    await flushEditorDeriveForTests();
    expect(screen.queryByText(/couldn't resolve automatically/i)).toBeNull();
  });

  it("opens the findings when Show is clicked", () => {
    useEditorStore.setState({ issuesExpanded: false });
    render(inArchitect(<PlanCheck />));
    expect(document.querySelector("[data-hearth-issues-expanded]")?.getAttribute("data-hearth-issues-expanded")).toBe(
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: "See details" }));
    expect(useEditorStore.getState().issuesExpanded).toBe(true);
    expect(screen.getByRole("button", { name: "Need a fix" })).toBeTruthy();
  });

  it("opens and collapses from the top-edge drag handle", () => {
    useEditorStore.setState({ issuesExpanded: false, issuesHeight: 200 });
    render(inArchitect(<PlanCheck />));
    const handle = document.querySelector("[data-hearth-issues-resize]");
    expect(handle).toBeTruthy();
    fireEvent.pointerDown(handle as HTMLElement, { clientY: 500, button: 0 });
    fireEvent.pointerMove(window, { clientY: 380 });
    fireEvent.pointerUp(window);
    expect(useEditorStore.getState().issuesExpanded).toBe(true);
    expect(useEditorStore.getState().issuesHeight).toBeGreaterThanOrEqual(96);

    const openedHeight = useEditorStore.getState().issuesHeight;
    fireEvent.pointerDown(handle as HTMLElement, { clientY: 300, button: 0 });
    fireEvent.pointerMove(window, { clientY: 560 });
    fireEvent.pointerUp(window);
    expect(useEditorStore.getState().issuesExpanded).toBe(false);
    expect(useEditorStore.getState().issuesHeight).toBe(openedHeight);
  });

  it("never says clear while the export would still say not ready", () => {
    const house = placedHouse();
    useEditorStore.getState().loadModel({ ...house, settings: { ...house.settings, site: undefined } });
    useEditorStore.setState({ issues: [], issuesExpanded: true, issuesFilter: "all", dismissedIssueKeys: [] });
    render(inArchitect(<PlanCheck />));
    expect(screen.queryByText(/the plan looks clear/i)).toBeNull();
    expect(screen.getByText("There is no lot")).toBeTruthy();
    expect(screen.getByText("The ground has not been described")).toBeTruthy();
    expect(screen.getByText("No structural engineer has checked it yet")).toBeTruthy();
    expect(screen.getByText("No lot yet, ground not described and 3 more")).toBeTruthy();

    const asked: string[] = [];
    const onAsk = (e: Event) => asked.push((e as CustomEvent<{ prompt: string }>).detail.prompt);
    window.addEventListener(ASK_ABOUT_FINDINGS_EVENT, onAsk);
    const row = document.querySelector('[data-hearth-readiness-gap="lot"]') as HTMLElement;
    fireEvent.click(within(row).getByText("Ask to fix"));
    window.removeEventListener(ASK_ABOUT_FINDINGS_EVENT, onAsk);
    expect(asked[0]).toMatch(/There is no lot/);
  });

  it("says clear only when Hearth knows the place, the checks pass, an engineer has checked it and it is approved", () => {
    useEditorStore.getState().loadModel(approvedHouse());
    useEditorStore.setState({ issues: [], issuesExpanded: true, issuesFilter: "all", dismissedIssueKeys: [] });
    render(inArchitect(<PlanCheck />));
    expect(screen.getAllByText(/the plan looks clear/i).length).toBeGreaterThan(0);
    expect(document.querySelector("[data-hearth-readiness-gap]")).toBeNull();
  });

  it("says a complete design has building approval to come, with a way to record it", () => {
    useEditorStore.getState().loadModel(checkedHouse());
    useEditorStore.setState({ issues: [], issuesExpanded: true, issuesFilter: "all", dismissedIssueKeys: [] });
    render(inArchitect(<PlanCheck />));
    expect(screen.getByText("No problems found in the design · building approval to come")).toBeTruthy();
    const approval = document.querySelector('[data-hearth-readiness-gap="approval"]') as HTMLElement;
    expect(within(approval).getByText("Not approved yet")).toBeTruthy();
    expect(within(approval).getByText("Ask about it")).toBeTruthy();
    fireEvent.click(within(approval).getByText("Record approval"));
    expect(screen.getByLabelText("Approval number from the building office")).toBeTruthy();
  });

  it("gives the findings summary one plain line that opens the same gaps, without findings by discipline", () => {
    const house = placedHouse();
    useEditorStore.getState().loadModel({ ...house, settings: { ...house.settings, site: undefined } });
    useEditorStore.setState({ issuesExpanded: false, issuesFilter: "all", dismissedIssueKeys: [] });
    render(inSimple(<FindingsSummary />));
    // Only the design's own problems count toward the alarm; the site, engineer and approval wait in the list.
    expect(screen.getByText(/^Not ready to build yet · \d+ things? to fix$/)).toBeTruthy();
    expect(screen.queryByText("Plan check")).toBeNull();
    fireEvent.click(screen.getByText("See details"));
    expect(document.querySelector('[data-hearth-readiness-gap="lot"]')).toBeTruthy();
    expect(document.querySelector('[data-hearth-readiness-gap="problems"]')).toBeTruthy();
    expect(document.querySelector("[data-hearth-finding-group]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Need a fix" })).toBeNull();
    // The lot is one of the house's technical settings, which Simple leaves out: it is settled by asking.
    const lot = document.querySelector('[data-hearth-readiness-gap="lot"]') as HTMLElement;
    expect(within(lot).queryByText("Set the lot")).toBeNull();
    expect(within(lot).getByText("Ask to fix")).toBeTruthy();
    const services = document.querySelector('[data-hearth-readiness-gap="services"]') as HTMLElement | null;
    expect(services).toBeTruthy();
    expect(services!.textContent).toContain("pipes outside the house");
  });

  it("asks to fix water and waste in the words the row shows", () => {
    const house = placedHouse();
    useEditorStore.getState().loadModel({ ...house, settings: { ...house.settings, site: undefined } });
    useEditorStore.setState({ issues: [], issuesExpanded: true, issuesFilter: "all", dismissedIssueKeys: [] });
    render(inSimple(<FindingsSummary />));
    const services = document.querySelector('[data-hearth-readiness-gap="services"]') as HTMLElement;
    expect(services.textContent).toContain("pipes outside the house");
    const asked: string[] = [];
    const onAsk = (e: Event) => asked.push((e as CustomEvent<{ prompt: string }>).detail.prompt);
    window.addEventListener(ASK_ABOUT_FINDINGS_EVENT, onAsk);
    fireEvent.click(within(services).getByText("Ask to fix"));
    window.removeEventListener(ASK_ABOUT_FINDINGS_EVENT, onAsk);
    expect(asked[0]).toContain("pipes outside the house");
    expect(asked[0]).not.toMatch(/plumbing outside the house|septic system/);
  });

  it("keeps the summary calm when only the site, engineer and approval are left, and leaves the paperwork to Architect", () => {
    const house = placedHouse();
    useEditorStore.getState().loadModel({ ...house, settings: { ...house.settings, site: undefined } });
    useEditorStore.setState({ issues: [], issuesExpanded: false, dismissedIssueKeys: [] });
    render(inSimple(<FindingsSummary />));
    expect(screen.getByText(/^No problems found in the design · \d+ things? to confirm$/)).toBeTruthy();
    expect(document.querySelector("[data-hearth-plan-check-tone]")?.getAttribute("data-hearth-plan-check-tone")).toBe("clear");
    fireEvent.click(screen.getByText("See details"));
    expect(document.querySelector('[data-hearth-readiness-gap="lot"]')).toBeTruthy();
    expect(document.querySelector('[data-hearth-readiness-gap="engineering"]')).toBeNull();
    expect(document.querySelector('[data-hearth-readiness-gap="approval"]')).toBeNull();
  });

  it("says building approval is still to come, and the open list says so instead of nothing", () => {
    useEditorStore.getState().loadModel(checkedHouse());
    useEditorStore.setState({ issues: [], issuesExpanded: false, issuesFilter: "all", dismissedIssueKeys: [] });
    render(inSimple(<FindingsSummary />));
    expect(screen.getByText("No problems found in the design · building approval to come")).toBeTruthy();
    fireEvent.click(screen.getByText("See details"));
    expect(screen.getByText("The building approval is still to come.")).toBeTruthy();
    expect(screen.queryByText("Nothing in this view.")).toBeNull();
  });

  it("says the reviews are recorded once an engineer has checked the house and it is approved", () => {
    useEditorStore.getState().loadModel(approvedHouse());
    useEditorStore.setState({ issues: [], issuesExpanded: false, dismissedIssueKeys: [] });
    render(inSimple(<FindingsSummary />));
    expect(screen.getByText("No problems found in the design · reviews recorded")).toBeTruthy();
    fireEvent.click(screen.getByText("See details"));
    expect(screen.getByText("The plan looks clear.")).toBeTruthy();
  });

  it("leads the closed summary with what is still unknown, ahead of notes", () => {
    const house = placedHouse();
    useEditorStore.getState().loadModel({ ...house, settings: { ...house.settings, location: undefined, site: { ...house.settings!.site, boundary: undefined } } });
    const levelId = house.levels[0]!.id;
    useEditorStore.setState({
      issues: Array.from({ length: 10 }, (_, i) =>
        defineIssue({ code: `hvac.note.${i}`, systemId: "hvac", severity: "info", message: `Note ${i}.`, elementIds: [], levelId }),
      ),
      issuesExpanded: false,
      dismissedIssueKeys: [],
    });
    render(inArchitect(<PlanCheck />));
    expect(screen.getByText("Location not set, no lot yet and 2 more · 10 notes")).toBeTruthy();
    expect(document.querySelector("[data-hearth-plan-check-tone]")?.getAttribute("data-hearth-plan-check-tone")).toBe("context");
  });

  it("offers a way to settle each gap by hand, without the design partner", () => {
    const house = placedHouse();
    useEditorStore.getState().loadModel({ ...house, settings: { ...house.settings, site: undefined } });
    useEditorStore.setState({ issues: [], issuesExpanded: true, issuesFilter: "all", dismissedIssueKeys: [] });
    render(inArchitect(<PlanCheck />));
    const lot = document.querySelector('[data-hearth-readiness-gap="lot"]') as HTMLElement;
    expect(within(lot).getByText("Not set yet")).toBeTruthy();
    const engineering = document.querySelector('[data-hearth-readiness-gap="engineering"]') as HTMLElement;
    expect(within(engineering).getByText("Not checked yet")).toBeTruthy();
    expect(within(engineering).getByText("Record the check")).toBeTruthy();
    expect(within(engineering).getByText("Ask about it")).toBeTruthy();
    fireEvent.click(within(lot).getByText("Set the lot"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByLabelText("Lot width")).toBeTruthy();
  });

  it("hides the bulk fix when nothing can be fixed in one go", () => {
    useEditorStore.setState({ issuesFilter: "all" });
    render(inArchitect(<PlanCheck />));
    expect(screen.queryByRole("button", { name: /fix what can be fixed/i })).toBeNull();
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
  });
});


describe("the plan check while the AI works", () => {
  const checked = (turnId: string, errors: number, warnings: number, info = 0): AgentEvent => ({
    type: "item.completed",
    threadId: "th_1",
    turnId,
    atMs: 1,
    item: { type: "toolCall", id: `it_${errors}`, callId: `c_${errors}`, tool: "house_validate", args: {}, status: "done", startedAtMs: 1, result: { ok: false, text: "Checked the plan", issues: { errors, warnings, info, sample: [] } } },
  });

  beforeEach(() => {
    class ResizeObserverMock {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    const house = createEmptyHouse();
    useEditorStore.getState().loadModel(house);
    useEditorStore.setState({
      issues: [defineIssue({ code: "electrical.gfci.missing", systemId: "electrical", severity: "error", message: "Kitchen outlet is not GFCI-protected.", elementIds: ["rec_1"], levelId: house.levels[0]!.id })],
      issuesExpanded: false,
      dismissedIssueKeys: [],
      agentTurns: { t1: { turnId: "t1", label: "Fix", before: house, open: true, modelId: house.id } },
    });
    useWorkingChecks.setState({ byTurn: {} });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useEditorStore.setState({ agentTurns: {} });
    useWorkingChecks.setState({ byTurn: {} });
  });

  const headline = () => document.querySelector("[data-hearth-issues] button span.font-medium");
  const working = () => document.querySelector("[data-hearth-plan-check-working]");

  it("keeps the house's own check as the headline and says the AI's latest check apart, quietly; it goes when the request ends", () => {
    render(inArchitect(<PlanCheck />));
    const houseSays = headline()?.textContent;
    const toneBefore = document.querySelector("[data-hearth-plan-check-tone]")?.getAttribute("data-hearth-plan-check-tone");
    expect(houseSays).toMatch(/need a fix|needs a fix/);
    expect(working()).toBeNull();

    act(() => noteWorkingCheck(checked("t1", 10, 5)));
    expect(working()?.textContent).toBe("Working: 10 need a fix · 5 worth a look");
    expect(working()?.querySelector("svg")).not.toBeNull();
    // the headline and its colour are still the house's own
    expect(headline()?.textContent).toBe(houseSays);
    expect(document.querySelector("[data-hearth-plan-check-tone]")?.getAttribute("data-hearth-plan-check-tone")).toBe(toneBefore);

    act(() => noteWorkingCheck({ type: "turn.completed", threadId: "th_1", turnId: "t1", status: "completed", durationMs: 1 }));
    expect(working()).toBeNull();
    expect(headline()?.textContent).toBe(houseSays);
  });

  it("goes back to the house's own check when the request is stopped, even if its events never say so", () => {
    render(inArchitect(<PlanCheck />));
    act(() => noteWorkingCheck(checked("t1", 10, 5)));
    expect(document.querySelector("[data-hearth-plan-check-working]")).not.toBeNull();
    act(() => {
      const turn = useEditorStore.getState().agentTurns.t1!;
      useEditorStore.setState({ agentTurns: { t1: { ...turn, open: false } } });
    });
    expect(document.querySelector("[data-hearth-plan-check-working]")).toBeNull();
  });

  it("never makes the house look more ready because the AI's check, so far, found nothing", () => {
    render(inArchitect(<PlanCheck />));
    const houseSays = headline()?.textContent;
    act(() => noteWorkingCheck(checked("t1", 0, 0)));
    expect(working()?.textContent).toBe("Working: nothing to fix or look at so far");
    // the house's own line, with what it still lacks outside the drawing, is untouched
    expect(headline()?.textContent).toBe(houseSays);
    expect(document.querySelector("[data-hearth-plan-check-tone]")?.getAttribute("data-hearth-plan-check-tone")).not.toBe("clear");
  });

  it("ignores a check from a request on another house", () => {
    render(inArchitect(<PlanCheck />));
    act(() => {
      const turn = useEditorStore.getState().agentTurns.t1!;
      useEditorStore.setState({ agentTurns: { t1: { ...turn, modelId: "another_house" } } });
      noteWorkingCheck(checked("t1", 10, 5));
    });
    expect(document.querySelector("[data-hearth-plan-check-working]")).toBeNull();
  });

  it("leaves the Findings summary of Simple alone", () => {
    render(inSimple(<FindingsSummary />));
    act(() => noteWorkingCheck(checked("t1", 10, 5)));
    expect(document.querySelector("[data-hearth-plan-check-working]")).toBeNull();
  });
});
