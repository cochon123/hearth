import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnId } from "@/agent/contracts";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ImagePreviewProvider } from "@/editor/chat/image/ExpandedImagePreview";
import { readMessageClipboard, writeMessageToClipboard } from "@/editor/chat/composer/message-clipboard";
import { TimelineRowView, type TimelineRowHandlers } from "./rows";
import type { TimelineRow } from "./types";

const row: TimelineRow = {
  kind: "user",
  id: "user-1",
  turnId: "tu_1" as TurnId,
  atMs: Date.now(),
  parts: [
    { type: "image", dataUrl: "data:image/png;base64,QUJD", name: "roof.png", mime: "image/png", bytes: 741 * 1024 },
    { type: "text", text: "Remove this " },
    { type: "image", dataUrl: "data:image/png;base64,REVG", name: "stair.png", mime: "image/png", bytes: 778 * 1024, inline: true },
    { type: "text", text: " please" },
  ],
};

const handlers: TimelineRowHandlers = {};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

describe("user message pictures", () => {
  it("shows every picture above the words and a chip where one was placed", () => {
    const { container } = render(
      <TooltipProvider>
        <ImagePreviewProvider>
          <TimelineRowView row={row} handlers={handlers} />
        </ImagePreviewProvider>
      </TooltipProvider>,
    );
    expect(container.querySelectorAll("[data-image-gallery] img")).toHaveLength(2);
    const chips = container.querySelectorAll("[data-image-chip]");
    expect(chips).toHaveLength(1);
    expect(chips[0]?.textContent).toBe("stair.png778 KB");
  });

  it("copies the message with its pictures", async () => {
    const written: ClipboardItem[] = [];
    class FakeClipboardItem {
      constructor(readonly items: Record<string, Blob>) {}
    }
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { write: async (items: ClipboardItem[]) => void written.push(...items), writeText: async () => undefined },
    });
    render(
      <TooltipProvider>
        <TimelineRowView row={row} handlers={handlers} />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /copy/i }));
    await waitFor(() => expect(written).toHaveLength(1));
    const flavors = (written[0] as unknown as FakeClipboardItem).items;
    const text = await flavors["text/plain"]!.text();
    const html = await flavors["text/html"]!.text();
    expect(text).toBe("Remove this [stair.png] please");
    expect(readMessageClipboard({ getData: (type) => (type === "text/plain" ? text : type === "text/html" ? html : "") })).toEqual(row.parts);
  });

  it("preserves pictures through a copy event when rich async writes fail", async () => {
    const plainWrite = vi.fn();
    vi.stubGlobal("ClipboardItem", class { constructor(readonly items: Record<string, Blob>) {} });
    vi.stubGlobal("navigator", { clipboard: { write: vi.fn().mockRejectedValue(new Error("Unavailable")), writeText: plainWrite } });
    const flavors: Record<string, string> = {};
    const data = { getData: (type: string) => flavors[type] ?? "", setData: (type: string, value: string) => { flavors[type] = value; } };
    const original = document.execCommand;
    document.execCommand = vi.fn(() => {
      const event = new Event("copy", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: data });
      document.activeElement?.dispatchEvent(event);
      return true;
    });
    const { container } = render(<textarea aria-label="Draft" />);
    const field = container.querySelector("textarea")!;
    field.focus();
    try {
      await writeMessageToClipboard(row.parts);
      expect(readMessageClipboard(data)).toEqual(row.parts);
      expect(plainWrite).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(field);
    } finally {
      document.execCommand = original;
    }
  });
});
