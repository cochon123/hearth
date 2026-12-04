import "@/editor/studio-ready.fixtures";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { placedHouse } from "@/core/readiness/test-house";
import { useEditorStore } from "@/editor/store";
import { EditorSessionContext } from "@/editor/session-context";
import { systemAccent } from "@/systems/accents";
import { BuildSheetView } from "./BuildSheetView";



afterEach(cleanup);

function showSheet() {
  return render(<EditorSessionContext.Provider value={useEditorStore.getState()}><BuildSheetView /></EditorSessionContext.Provider>);
}

it("shows an unavailable state for a failed initial quantity check", () => {
  useEditorStore.getState().loadModel(placedHouse());
  useEditorStore.setState({ quantities: [], derivedFor: null, derivedPending: false, derivedError: "Check failed" });
  showSheet();
  expect(screen.getByText("Materials unavailable")).toBeTruthy();
  expect(screen.queryByText("No quantities yet")).toBeNull();
});

it("splits the total by kind of work in each one's colour on the plan, with the totals outside the scrolling rows", () => {
  useEditorStore.getState().loadModel(placedHouse());
  const { container } = showSheet();
  const split = container.querySelectorAll("[data-hearth-cost-split] li");
  expect(split.length).toBeGreaterThan(0);
  const architecture = [...split].find((li) => li.textContent?.includes("Architecture"));
  expect(architecture).toBeTruthy();
  const dot = architecture!.querySelector("span") as HTMLElement;
  expect(dot.style.background).toBe(hexToRgb(systemAccent("architecture")));
  const totals = container.querySelector("[data-hearth-build-sheet-totals]");
  expect(totals?.closest(".hearth-overlay-scroll")).toBeNull();
  expect(totals?.textContent).toContain("Grand total");
});

function hexToRgb(hex: string): string {
  const n = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16);
  return `rgb(${n(1)}, ${n(3)}, ${n(5)})`;
}

it("preserves cents in printable unit prices", () => {
  useEditorStore.getState().loadModel(placedHouse());
  const line = useEditorStore.getState().quantities.find((line) => line.priced !== false)!;
  expect(line).toBeTruthy();
  useEditorStore.getState().setPriceOverride(line.id, 0.28);
  render(<EditorSessionContext.Provider value={useEditorStore.getState()}><BuildSheetView printable /></EditorSessionContext.Provider>);
  expect(screen.getByText("$0.28")).toBeTruthy();
});
