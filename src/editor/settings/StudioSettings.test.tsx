import "@/editor/studio-ready.fixtures";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { HEARTH_VERSION } from "@/lib/version";
import { approvalCheck, engineeringCheck } from "@/core/readiness";
import { placedHouse } from "@/core/readiness/test-house";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import { StudioSettings } from "./StudioSettings";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
});

describe("StudioSettings", () => {
  it("shows general section and switches to the house", () => {
    useExperienceStore.getState().setMode("architect");
    render(<StudioSettings open onOpenChange={() => undefined} initialSection="general" />);
    expect(screen.getByText("Experience")).toBeTruthy();
    expect(screen.getByText("Daylight")).toBeTruthy();
    expect(screen.getByText("Walkthrough picture")).toBeTruthy();
    expect(screen.getByText("Walkthrough brightness")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "This house" }));
    expect(screen.getByText("Location")).toBeTruthy();
    expect(screen.getByText("Climate")).toBeTruthy();
    expect(screen.getByText("Building rules")).toBeTruthy();
  });

  it("opens on a house row when asked, and records an engineer's check only with their name", async () => {
    useExperienceStore.getState().setMode("architect");
    useEditorStore.getState().loadModel(placedHouse());
    render(<StudioSettings open onOpenChange={() => undefined} focusRow="engineer" />);
    expect(screen.getByText("Location")).toBeTruthy();
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    expect(document.getElementById("settings-row-engineer")?.dataset.focused).toBe("true");
    const record = screen.getByRole("button", { name: "Record the check" }) as HTMLButtonElement;
    expect(record.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Name of the structural engineer who checked it"), { target: { value: "Jo Martin" } });
    expect(record.disabled).toBe(false);
    fireEvent.click(record);
    const recorded = useEditorStore.getState().model.settings?.engineering;
    expect(recorded?.engineer).toBe("Jo Martin");
    expect(recorded?.confirmedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(engineeringCheck(useEditorStore.getState().model)).toBe("confirmed");
    expect(screen.getByText(/Reviewed by Jo Martin \(structural engineer\), /)).toBeTruthy();
    fireEvent.click(within(document.getElementById("settings-row-engineer")!).getByRole("button", { name: "Clear" }));
    expect(useEditorStore.getState().model.settings?.engineering).toBeUndefined();
  });

  it("records the building approval with its number", async () => {
    useExperienceStore.getState().setMode("architect");
    useEditorStore.getState().loadModel(placedHouse());
    render(<StudioSettings open onOpenChange={() => undefined} focusRow="approval" />);
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    expect(document.getElementById("settings-row-approval")?.dataset.focused).toBe("true");
    fireEvent.change(screen.getByLabelText("Approval number from the building office"), { target: { value: "PC 069 123" } });
    fireEvent.click(screen.getByRole("button", { name: "Record approval" }));
    expect(useEditorStore.getState().model.settings?.approval?.reference).toBe("PC 069 123");
    expect(approvalCheck(useEditorStore.getState().model)).toBe("confirmed");
  });

  it("lists every shortcut group in Architect and filters via search", () => {
    useExperienceStore.getState().setMode("architect");
    render(<StudioSettings open onOpenChange={() => undefined} initialSection="shortcuts" />);
    expect(screen.getByText("New conversation")).toBeTruthy();
    expect(screen.getByText("Choose model")).toBeTruthy();
    expect(screen.getByText("Duplicate")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search settings"), { target: { value: "xyz-no-match" } });
    expect(screen.getByText("No settings found")).toBeTruthy();
  });

  it("keeps the AI's model and care choices out of Simple, shortcuts and all", () => {
    useExperienceStore.getState().setMode("beginner");
    render(<StudioSettings open onOpenChange={() => undefined} initialSection="shortcuts" />);
    expect(screen.getByText("New conversation")).toBeTruthy();
    expect(screen.getByText("Move the plan")).toBeTruthy();
    expect(screen.queryByText("Choose model")).toBeNull();
    expect(screen.queryByText("Choose care")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Design partners" }));
    expect(screen.queryByText("Starting model")).toBeNull();
    expect(screen.queryByText("Care")).toBeNull();
    expect(screen.queryByText("Practice")).toBeNull();
  });

  it("keeps the house's technical rows out of Simple: where it stands and how it is built, the engineer's check and the approval, and search does not find them", () => {
    useExperienceStore.getState().setMode("beginner");
    render(<StudioSettings open onOpenChange={() => undefined} initialSection="house" />);
    for (const row of ["Location", "Measurements", "Money"]) expect(screen.getByText(row)).toBeTruthy();
    for (const row of ["Climate", "Building rules", "Lot", "Setbacks", "North", "Ground", "Water and waste", "Outside walls", "Roof build-up", "Lowest floor", "Windows", "Engineer's check", "Building approval"]) {
      expect(screen.queryByText(row)).toBeNull();
    }
    fireEvent.change(screen.getByLabelText("Search settings"), { target: { value: "engineer" } });
    expect(screen.getByText("No settings found")).toBeTruthy();
  });

  it("shows the model and care choices in Architect", () => {
    useExperienceStore.getState().setMode("architect");
    render(<StudioSettings open onOpenChange={() => undefined} initialSection="partners" />);
    expect(screen.getByText("Starting model")).toBeTruthy();
    expect(screen.getByText("Care")).toBeTruthy();
  });

  it("finds a single shortcut by name and jumps to its page", () => {
    render(<StudioSettings open onOpenChange={() => undefined} initialSection="general" />);
    fireEvent.change(screen.getByLabelText("Search settings"), { target: { value: "redo" } });
    expect(screen.getByText("Redo")).toBeTruthy();
    expect(screen.queryByText("New conversation")).toBeNull();
  });

  it("finds walkthrough daylight from the words people use", () => {
    render(<StudioSettings open onOpenChange={() => undefined} initialSection="general" />);
    fireEvent.change(screen.getByLabelText("Search settings"), { target: { value: "morning" } });
    expect(screen.getByText("Daylight")).toBeTruthy();
    expect(screen.queryByText("Experience")).toBeNull();
  });

  it("finds house settings by the words people use", () => {
    render(<StudioSettings open onOpenChange={() => undefined} initialSection="general" />);
    fireEvent.change(screen.getByLabelText("Search settings"), { target: { value: "currency" } });
    expect(screen.getByText("Money")).toBeTruthy();
    expect(screen.queryByText("Climate")).toBeNull();
  });

  it("shows the real version and offers to bring houses back", () => {
    let asked = false;
    render(
      <StudioSettings
        open
        onOpenChange={() => undefined}
        initialSection="houses"
        onBringInHouses={() => {
          asked = true;
        }}
      />,
    );
    expect(screen.getByText(HEARTH_VERSION)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Choose backup…" }));
    expect(asked).toBe(true);
  });
});
