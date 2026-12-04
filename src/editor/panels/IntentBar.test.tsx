import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { runStudioExport } from "@/editor/studio-export";
import { useExperienceStore } from "@/editor/experience/store";
import { IntentBar } from "./IntentBar";

vi.mock("@/editor/studio-export", () => ({ runStudioExport: vi.fn() }));
vi.mock("@/components/ui/command", () => ({
  CommandDialog: ({ open, children }: { open: boolean; children: ReactNode }) => open ? <div>{children}</div> : null,
  CommandInput: ({ placeholder }: { placeholder?: string }) => <input placeholder={placeholder} />,
  CommandEmpty: () => null,
  CommandGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CommandList: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CommandShortcut: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  CommandItem: ({ children, onSelect }: { children: ReactNode; onSelect: () => void }) => <button onClick={onSelect}>{children}</button>,
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function Search() {
  const [open, setOpen] = useState(true);
  return <IntentBar open={open} onOpenChange={setOpen} />;
}

it("reports a failed plan check after the search menu has closed", async () => {
  useExperienceStore.getState().setMode("architect");
  vi.mocked(runStudioExport).mockRejectedValue(new Error("Could not finish the plan check."));
  render(<Search />);
  fireEvent.click(screen.getByText("Export plan SVG"));
  expect(await screen.findByText("Could not export")).toBeTruthy();
  expect(screen.getByText("Could not finish the plan check.")).toBeTruthy();
  expect(screen.queryByText("Export plan SVG")).toBeNull();
  expect(runStudioExport).toHaveBeenCalledWith("svg");
});

it("in Simple, the search only says search", () => {
  useExperienceStore.getState().setMode("beginner");
  render(<Search />);
  expect(screen.getByPlaceholderText("Search")).toBeTruthy();
  expect(screen.queryByPlaceholderText(/ask for a change/i)).toBeNull();
});

it("offers Simple no file formats, only plain saving and opening", () => {
  useExperienceStore.getState().setMode("beginner");
  render(<Search />);
  expect(screen.getByText("Save a copy of the house")).toBeTruthy();
  expect(screen.getByText("Open a saved house")).toBeTruthy();
  for (const word of ["JSON", "SVG", "DXF", "FreeCAD", "Revit"]) {
    expect(screen.queryByText(new RegExp(word))).toBeNull();
  }
});
