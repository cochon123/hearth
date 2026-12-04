import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useEditorStore } from "@/editor/store";
import { useExploreStore } from "@/explore/store";
import { ExploreViewChip } from "./ExploreViewChip";

afterEach(() => {
  cleanup();
  useEditorStore.getState().setViewMode("three");
  useExploreStore.getState().setIncludeView(true);
});

function show() {
  return render(
    <TooltipProvider>
      <ExploreViewChip />
    </TooltipProvider>,
  );
}

describe("ExploreViewChip", () => {
  it("is not there outside the walkthrough", () => {
    useEditorStore.getState().setViewMode("three");
    show();
    expect(screen.queryByRole("button", { name: "Your view" })).toBeNull();
  });

  it("is on by default while walking through, and can be switched off", () => {
    useEditorStore.getState().setViewMode("explore");
    show();
    const chip = screen.getByRole("button", { name: "Your view" });
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(chip);
    expect(useExploreStore.getState().includeView).toBe(false);
    expect(chip.getAttribute("aria-pressed")).toBe("false");
  });
});
