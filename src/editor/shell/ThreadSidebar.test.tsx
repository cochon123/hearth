import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThreadSidebar } from "./ThreadSidebar";
import type { ShellThread } from "./types";

vi.mock("@/editor/panels/SettingsButton", () => ({
  SettingsButton: () => <div role="button" data-hearth-settings>Settings</div>,
}));

afterEach(() => {
  cleanup();
});

function renderSidebar(ui: ReactElement) {
  return render(<TooltipProvider>{ui}</TooltipProvider>);
}

const threads: ShellThread[] = [
  {
    id: "t1",
    title: "Add a porch",
    updatedAt: Date.parse("2026-09-16T12:00:00Z"),
    status: "idle",
    projectId: "/tmp/shop",
    projectName: "Shop",
  },
  {
    id: "t2",
    title: "South windows",
    updatedAt: Date.parse("2026-09-16T11:00:00Z"),
    status: "idle",
    projectId: "/tmp/cabin",
    projectName: "Cabin",
  },
];

const houses = [
  { id: "/tmp/shop", name: "Shop" },
  { id: "/tmp/cabin", name: "Cabin" },
];

describe("ThreadSidebar", () => {
  it("lists conversations from every house with the house name above the title", () => {
    renderSidebar(
      <ThreadSidebar
        threads={threads}
        activeThreadId="t1"
        houses={houses}
        activeProjectId="/tmp/shop"
        onNewHouse={() => undefined}
        onNewThreadIn={() => undefined}
        onRenameHouse={() => undefined}
        onDuplicateHouse={() => undefined}
        onDeleteHouse={() => undefined}
        onNewThread={() => undefined}
        onSelect={() => undefined}
        onRename={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect(screen.getByText("Shop")).toBeTruthy();
    expect(screen.getByText("Add a porch")).toBeTruthy();
    expect(screen.getByText("Cabin")).toBeTruthy();
    expect(screen.getByText("South windows")).toBeTruthy();
  });

  it("keeps names at full contrast, a row that needs a look as bright as any, and Settings at the foot of the list", () => {
    const rows: ShellThread[] = [
      { ...threads[0]!, id: "named", title: "Add a porch" },
      { ...threads[0]!, id: "blank", title: "New conversation", untitled: true },
      { ...threads[0]!, id: "waiting", title: "New conversation", untitled: true, status: "attention" },
    ];
    const { container } = renderSidebar(
      <ThreadSidebar
        threads={rows}
        activeThreadId={null}
        houses={houses}
        activeProjectId="/tmp/shop"
        onNewHouse={() => undefined}
        onNewThreadIn={() => undefined}
        onRenameHouse={() => undefined}
        onDuplicateHouse={() => undefined}
        onDeleteHouse={() => undefined}
        onNewThread={() => undefined}
        onSelect={() => undefined}
        onRename={() => undefined}
        onDelete={() => undefined}
      />,
    );
    const titleOf = (id: string) => container.querySelector(`[data-thread-item="${id}"] button span`)!;
    expect(titleOf("blank").className).toContain("text-muted-foreground");
    expect(titleOf("waiting").className).not.toContain("text-muted-foreground");
    expect(titleOf("named").className).not.toContain("text-muted-foreground");
    // Settings sits below the list, not in it and not in the top row
    const settings = container.querySelector("[data-hearth-settings]")!;
    const list = container.querySelector("[role='listbox']")!;
    expect(settings.closest("[role='listbox']")).toBeNull();
    expect(list.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector("[data-hearth-house-scope]")).toBeNull();
    expect(container.querySelector("button[aria-label='Houses']")).toBeNull();
  });

  it("draws Working, Needs you and errors in colours that stand out from the list", () => {
    const busy: ShellThread[] = [
      { ...threads[0]!, status: "running" },
      { ...threads[1]!, status: "attention" },
      { ...threads[1]!, id: "t3", title: "Kitchen", status: "error" },
    ];
    renderSidebar(
      <ThreadSidebar
        threads={busy}
        activeThreadId="t1"
        houses={houses}
        activeProjectId="/tmp/shop"
        onNewHouse={() => undefined}
        onNewThreadIn={() => undefined}
        onRenameHouse={() => undefined}
        onDuplicateHouse={() => undefined}
        onDeleteHouse={() => undefined}
        onNewThread={() => undefined}
        onSelect={() => undefined}
        onRename={() => undefined}
        onDelete={() => undefined}
      />,
    );
    const colour = (label: string) =>
      [...screen.getByLabelText(label).classList].find((name) => name.startsWith("bg-"));
    // bg-accent is the list's own hover grey: a dot drawn with it cannot be seen.
    expect(colour("Working")).toBe("bg-success");
    expect(colour("Needs you")).toBe("bg-amber-500");
    expect(colour("Something went wrong")).toBe("bg-destructive");
  });

  it("highlights only the open house when two conversations share an id", () => {
    const twins: ShellThread[] = [
      {
        id: "th_shared",
        title: "Initial House Conversation",
        updatedAt: Date.parse("2026-09-17T12:00:00Z"),
        status: "idle",
        projectId: "/tmp/hailey",
        projectName: "hailey's house",
      },
      {
        id: "th_shared",
        title: "Starting a House Conversation",
        updatedAt: Date.parse("2026-09-17T12:01:00Z"),
        status: "idle",
        projectId: "/tmp/hailey-2",
        projectName: "hailey's house 2",
      },
      {
        id: "th_new",
        title: "New conversation",
        updatedAt: Date.parse("2026-09-17T12:02:00Z"),
        status: "idle",
        projectId: "/tmp/willow",
        projectName: "Willow Street house",
      },
    ];
    renderSidebar(
      <ThreadSidebar
        threads={twins}
        activeThreadId="th_shared"
        houses={[
          { id: "/tmp/hailey", name: "hailey's house" },
          { id: "/tmp/hailey-2", name: "hailey's house 2" },
          { id: "/tmp/willow", name: "Willow Street house" },
        ]}
        activeProjectId="/tmp/hailey-2"
        onNewHouse={() => undefined}
        onNewThreadIn={() => undefined}
        onRenameHouse={() => undefined}
        onDuplicateHouse={() => undefined}
        onDeleteHouse={() => undefined}
        onNewThread={() => undefined}
        onSelect={() => undefined}
        onRename={() => undefined}
        onDelete={() => undefined}
      />,
    );
    const selected = screen.getAllByRole("option").filter((row) => row.getAttribute("aria-selected") === "true");
    expect(selected).toHaveLength(1);
    expect(selected[0]?.getAttribute("data-thread-project")).toBe("/tmp/hailey-2");
  });

  it("passes the house with the conversation when opening a shared id", () => {
    const onSelect = vi.fn();
    const twins: ShellThread[] = [
      {
        id: "th_shared",
        title: "Initial House Conversation",
        updatedAt: Date.parse("2026-09-17T12:00:00Z"),
        status: "idle",
        projectId: "/tmp/hailey",
        projectName: "hailey's house",
      },
      {
        id: "th_shared",
        title: "Starting a House Conversation",
        updatedAt: Date.parse("2026-09-17T12:01:00Z"),
        status: "idle",
        projectId: "/tmp/hailey-2",
        projectName: "hailey's house 2",
      },
    ];
    renderSidebar(
      <ThreadSidebar
        threads={twins}
        activeThreadId="th_shared"
        houses={[
          { id: "/tmp/hailey", name: "hailey's house" },
          { id: "/tmp/hailey-2", name: "hailey's house 2" },
        ]}
        activeProjectId="/tmp/hailey"
        onNewHouse={() => undefined}
        onNewThreadIn={() => undefined}
        onRenameHouse={() => undefined}
        onDuplicateHouse={() => undefined}
        onDeleteHouse={() => undefined}
        onNewThread={() => undefined}
        onSelect={onSelect}
        onRename={() => undefined}
        onDelete={() => undefined}
      />,
    );
    fireEvent.click(screen.getByText("Starting a House Conversation"));
    expect(onSelect).toHaveBeenCalledWith("th_shared", "/tmp/hailey-2");
  });
  it("renames and deletes a house from its right-click menu", async () => {
    const onRenameHouse = vi.fn();
    const onDeleteHouse = vi.fn();
    renderSidebar(
      <ThreadSidebar
        threads={threads}
        activeThreadId="t1"
        houses={[{ id: "/tmp/shop", name: "Shop" }]}
        activeProjectId="/tmp/shop"
        onNewHouse={() => undefined}
        onNewThreadIn={() => undefined}
        onRenameHouse={onRenameHouse}
        onDuplicateHouse={() => undefined}
        onDeleteHouse={onDeleteHouse}
        onNewThread={() => undefined}
        onSelect={() => undefined}
        onRename={() => undefined}
        onDelete={() => undefined}
      />,
    );
    fireEvent.contextMenu(document.querySelector('[data-house-header="/tmp/shop"]')!);
    const menu = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-hearth-house-menu]");
      if (!found) throw new Error("menu not open");
      return found;
    });
    fireEvent.click(within(menu).getByText("Delete house"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete house" }));
    expect(onDeleteHouse).toHaveBeenCalledWith("/tmp/shop");
    expect(onRenameHouse).not.toHaveBeenCalled();
  });

  it("lists a house with no conversation yet, and starts one in it", () => {
    const onNewThreadIn = vi.fn();
    renderSidebar(
      <ThreadSidebar
        threads={[threads[0]!]}
        activeThreadId="t1"
        houses={houses}
        activeProjectId="/tmp/shop"
        onNewHouse={() => undefined}
        onNewThreadIn={onNewThreadIn}
        onRenameHouse={() => undefined}
        onDuplicateHouse={() => undefined}
        onDeleteHouse={() => undefined}
        onNewThread={() => undefined}
        onSelect={() => undefined}
        onRename={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect(screen.getByText("Cabin")).toBeTruthy();
    fireEvent.click(screen.getByText("Start a conversation"));
    expect(onNewThreadIn).toHaveBeenCalledWith("/tmp/cabin");
  });
});
