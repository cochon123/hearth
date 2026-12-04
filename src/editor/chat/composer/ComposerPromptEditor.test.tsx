import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import {
  $createRangeSelection,
  $getRoot,
  $isElementNode,
  $isTextNode,
  $setSelection,
  COPY_COMMAND,
  CUT_COMMAND,
  PASTE_COMMAND,
  getNearestEditorFromDOMNode,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UserInputPart } from "@/agent/contracts";
import { ComposerPromptEditor, type ComposerPromptEditorHandle } from "./ComposerPromptEditor";
import type { ComposerDocNode } from "./composer-logic";
import { readMessageClipboard } from "./message-clipboard";

// The real editor owns selections and clipboard commands; only the menu presentation is simplified.
vi.mock("./ComposerCommandMenu", () => ({
  ComposerCommandMenu: ({ items, onSelect }: {
    items: { id: string; label: string }[];
    onSelect: (item: { id: string; label: string }) => void;
  }) => items.map((item) => <button key={item.id} onClick={() => onSelect(item)}>{item.label}</button>),
}));

afterEach(cleanup);

const picture = {
  type: "image" as const,
  id: "stair",
  name: "stair.png",
  dataUrl: "data:image/png;base64,QUJD",
  mime: "image/png" as const,
  bytes: 3,
};
const initialNodes: ComposerDocNode[] = [
  { type: "text", text: "Move this " },
  { type: "image", id: picture.id, name: picture.name, bytes: picture.bytes },
  { type: "text", text: " beside window" },
];

function clipboardEvent(type: string, files: File[] = []) {
  const flavors: Record<string, string> = {};
  const data = {
    files,
    items: [],
    getData: (type: string) => flavors[type] ?? "",
    setData: (type: string, value: string) => { flavors[type] = value; },
  };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: data });
  return { event: event as ClipboardEvent, data };
}

function mount(nodes = initialNodes, lazyMentions = false) {
  const ref = createRef<ComposerPromptEditorHandle>();
  const onPasteFiles = vi.fn();
  const onPasteMessage = vi.fn<(parts: UserInputPart[]) => void>();
  const rendered = render(<ComposerPromptEditor
    ref={ref}
    placeholder="Describe the house"
    initialNodes={nodes}
    mentionItems={lazyMentions ? [] : [{ id: "kitchen", label: "Kitchen", hint: "Room", insert: "@Kitchen", kind: "room", ids: ["room-1"] }]}
    getMentionItems={lazyMentions ? () => [{ id: "kitchen", label: "Kitchen", hint: "Room", insert: "@Kitchen", kind: "room", ids: ["room-1"] }] : undefined}
    slashItems={[]}
    onDocChange={() => {}}
    onSend={() => {}}
    onSlashAction={() => {}}
    onHistory={() => false}
    onPasteFiles={onPasteFiles}
    onPasteMessage={onPasteMessage}
    imageFor={(id) => id === picture.id ? picture : undefined}
  />);
  const field = screen.getByRole("textbox", { name: "Message Hearth" });
  const editor = getNearestEditorFromDOMNode(field)!;
  return { ...rendered, ref, editor, onPasteFiles, onPasteMessage };
}

describe("composer picture editing", () => {
  it.each([false, true])("copies partial words and their picture in either selection direction (%s)", (backward) => {
    const { editor } = mount();
    act(() => editor.update(() => {
      const paragraph = $getRoot().getFirstChildOrThrow();
      if (!$isElementNode(paragraph)) throw new Error("Expected a paragraph");
      const first = paragraph.getFirstChildOrThrow();
      const last = paragraph.getLastChildOrThrow();
      if (!$isTextNode(first) || !$isTextNode(last)) throw new Error("Expected words around the picture");
      const selection = $createRangeSelection();
      selection.setTextNodeRange(backward ? last : first, backward ? 7 : 5, backward ? first : last, backward ? 5 : 7);
      $setSelection(selection);
    }, { discrete: true }));
    const { event, data } = clipboardEvent("copy");
    act(() => { editor.dispatchCommand(COPY_COMMAND, event); });
    expect(event.defaultPrevented).toBe(true);
    expect(readMessageClipboard(data)).toEqual([
      { type: "text", text: "this " },
      { type: "image", name: picture.name, dataUrl: picture.dataUrl, mime: picture.mime, bytes: picture.bytes, inline: true },
      { type: "text", text: " beside" },
    ]);
  });

  it("cuts the selected words with their picture, then delivers them on paste", async () => {
    const { editor, ref, onPasteMessage } = mount();
    act(() => editor.update(() => { $getRoot().select(0, 1); }, { discrete: true }));
    const { event, data } = clipboardEvent("cut");
    act(() => { editor.dispatchCommand(CUT_COMMAND, event); });
    await waitFor(() => expect(ref.current?.getText()).toBe(""));
    const paste = clipboardEvent("paste");
    for (const type of ["text/plain", "text/html"]) paste.data.setData(type, data.getData(type));
    act(() => { editor.dispatchCommand(PASTE_COMMAND, paste.event); });
    expect(onPasteMessage).toHaveBeenCalledWith(readMessageClipboard(data));
  });

  it("leaves selected words intact until a pasted picture is accepted", () => {
    const { editor, ref, onPasteFiles } = mount();
    act(() => editor.update(() => { $getRoot().select(0, 1); }, { discrete: true }));
    const file = new File(["picture"], "stair.png", { type: "image/png" });
    const { event } = clipboardEvent("paste", [file]);
    act(() => { editor.dispatchCommand(PASTE_COMMAND, event); });
    expect(onPasteFiles).toHaveBeenCalledWith([file], true);
    expect(ref.current?.serialize()).toEqual(initialNodes);
  });

  it.each([false, true])("inserts a room reference while keeping its picture (lazy mentions: %s)", async (lazy) => {
    const nodes: ComposerDocNode[] = [...initialNodes.slice(0, 2), { type: "text", text: " in @ki" }];
    const { editor, ref } = mount(nodes, lazy);
    act(() => editor.update(() => { $getRoot().selectEnd(); }, { discrete: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Kitchen" }));
    await waitFor(() => expect(ref.current?.serialize()).toEqual([
      ...nodes.slice(0, 2),
      { type: "text", text: " in " },
      { type: "mention", kind: "room", ids: ["room-1"], label: "Kitchen" },
      { type: "text", text: " " },
    ]));
  });

  it("restores multiline words and picture positions when remounted", () => {
    const nodes: ComposerDocNode[] = [...initialNodes, { type: "text", text: "\nKeep the landing\n\nAnd the door" }];
    const first = mount(nodes);
    const saved = first.ref.current!.serialize();
    first.unmount();
    const restored = mount(saved);
    expect(restored.ref.current!.serialize()).toEqual(saved);
    expect(restored.ref.current!.getText()).toBe("Move this [stair.png] beside window\nKeep the landing\n\nAnd the door");
  });
});
