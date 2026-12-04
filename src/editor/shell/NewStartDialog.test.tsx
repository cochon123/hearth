import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewStartDialog } from "./NewStartDialog";

afterEach(() => cleanup());

describe("NewStartDialog", () => {
  it("starts empty by default", async () => {
    const onNewProject = vi.fn();
    render(<NewStartDialog open onOpenChange={() => undefined} onNewProject={onNewProject} />);
    fireEvent.click(screen.getByText("Create house"));
    await waitFor(() => expect(onNewProject).toHaveBeenCalledWith("Untitled house", "scratch"));
  });

  it("starts from the default house when chosen", async () => {
    const onNewProject = vi.fn();
    render(<NewStartDialog open onOpenChange={() => undefined} onNewProject={onNewProject} />);
    fireEvent.click(screen.getByText("Default house"));
    fireEvent.click(screen.getByText("Create house"));
    await waitFor(() => expect(onNewProject).toHaveBeenCalledWith("Untitled house", "sample"));
  });
});
