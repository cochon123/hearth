"use client";

import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  COPY_COMMAND,
  CUT_COMMAND,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  KEY_TAB_COMMAND,
  PASTE_COMMAND,
  type EditorState,
  type LexicalNode,
  type RangeSelection,
} from "lexical";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { composerEnterAction, composerShortcutAction } from "@/editor/ai/composer-keys";
import type { MentionItem, SlashItem } from "@/editor/ai/suggestions";
import { FOCUS_COMPOSER_EVENT } from "@/editor/shell/events";
import type { UserInputPart } from "@/agent/contracts";
import { filesFromClipboard } from "./attachments";
import type { ComposerDocNode } from "./composer-logic";
import { composerDocHasProse, detectComposerTrigger, serializeComposerDocClean } from "./composer-logic";
import { ComposerCommandMenu, type ComposerCommandMenuItem } from "./ComposerCommandMenu";
import { $createImageChipNode, $isImageChipNode, ImageChipNode, type ImageChipPayload } from "./ImageChipNode";
import { $createMentionNode, $isMentionNode, MentionNode } from "./MentionNode";
import { readMessageClipboard, setMessageClipboardData } from "./message-clipboard";

export interface ComposerPromptEditorHandle {
  serialize(): ComposerDocNode[];
  getText(): string;
  setText(text: string): void;
  clear(): void;
  focus(): void;
  /** Whether the prompt has words in it, ignoring chips. */
  hasProse(): boolean;
  /** Places picture chips at the caret, or at the end when the caret is elsewhere. */
  insertImages(images: ReadonlyArray<ImageChipPayload>): void;
  /** Places pasted message content at the caret. */
  insertDoc(nodes: ReadonlyArray<ComposerDocNode>): void;
  /** Drops every chip for a picture that left the message. */
  removeImage(id: string): void;
}

type DraftImageSource = Extract<UserInputPart, { type: "image" }> & { id: string };

interface ComposerPromptEditorProps {
  disabled?: boolean;
  placeholder: string;
  compact?: boolean;
  initialText?: string;
  initialNodes?: ReadonlyArray<ComposerDocNode>;
  focusRequest?: object | null;
  mentionItems: MentionItem[];
  getMentionItems?: (query: string) => MentionItem[];
  slashItems: SlashItem[];
  browsingHistory?: boolean;
  onDocChange: (text: string, nodes: ComposerDocNode[]) => void;
  onSend: () => void;
  onSlashAction: (action: "issues" | "model" | "effort", item: { insert: string }) => void;
  onHistory: (direction: "backward" | "forward") => boolean;
  /** Pictures and files pasted in; `replacedSelection` means the paste took the place of selected words. */
  onPasteFiles: (files: File[], replacedSelection: boolean) => void;
  /** A message copied from Hearth, with its pictures. */
  onPasteMessage: (parts: UserInputPart[]) => void;
  imageFor: (id: string) => DraftImageSource | undefined;
}

function $docToLexicalNodes(nodes: ReadonlyArray<ComposerDocNode>): LexicalNode[] {
  const out: LexicalNode[] = [];
  for (const node of nodes) {
    if (node.type === "mention") {
      out.push($createMentionNode({ kind: node.kind, ids: node.ids, label: node.label }));
    } else if (node.type === "image") {
      out.push($createImageChipNode({ id: node.id, name: node.name, bytes: node.bytes }));
    } else {
      node.text.split("\n").forEach((line, index) => {
        if (index > 0) out.push($createLineBreakNode());
        if (line) out.push($createTextNode(line));
      });
    }
  }
  return out;
}

function $resetToDoc(nodes: ReadonlyArray<ComposerDocNode>) {
  const root = $getRoot();
  root.clear();
  const paragraph = $createParagraphNode();
  paragraph.append(...$docToLexicalNodes(nodes));
  root.append(paragraph);
}

function $insertAtCaret(nodes: LexicalNode[]) {
  if (nodes.length === 0) return;
  const selection = $getSelection();
  if ($isRangeSelection(selection)) {
    selection.insertNodes(nodes);
    return;
  }
  const root = $getRoot();
  const last = root.getLastChild();
  const paragraph = $isElementNode(last) ? last : $createParagraphNode();
  if (paragraph !== last) root.append(paragraph);
  paragraph.append(...nodes);
  nodes[nodes.length - 1]?.selectEnd();
}

function $triggerAtCaret() {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null;
  const node = selection.anchor.getNode();
  if (!$isTextNode(node)) return null;
  const root = $getRoot();
  const prefix = selection.clone();
  prefix.anchor.set(root.getKey(), 0, "element");
  const cursor = prefix.getTextContent().length;
  const trigger = detectComposerTrigger(root.getTextContent(), cursor);
  if (!trigger) return null;
  const start = selection.anchor.offset - (cursor - trigger.rangeStart);
  if (start < 0) return null;
  const range = selection.clone();
  range.anchor.set(node.getKey(), start, "text");
  return { trigger, range };
}

function $replaceTrigger(nodes: LexicalNode[]) {
  const match = $triggerAtCaret();
  if (!match) return;
  $setSelection(match.range);
  match.range.insertNodes(nodes);
}

/** Whether the character just before a collapsed caret would run into an inserted chip. */
function $caretTouchesWord(): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    const last = $getRoot().getLastDescendant();
    return $isTextNode(last) ? !/\s$/.test(last.getTextContent()) : last != null && !$isLineBreakNode(last);
  }
  const anchor = selection.anchor;
  const node = anchor.getNode();
  if ($isTextNode(node)) {
    const before = node.getTextContent().slice(0, anchor.offset);
    if (before) return !/\s$/.test(before);
    const previous = node.getPreviousSibling();
    return previous != null && !$isLineBreakNode(previous) && !/\s$/.test(previous.getTextContent());
  }
  if ($isElementNode(node)) {
    const previous = node.getChildAtIndex(anchor.offset - 1);
    return previous != null && !$isLineBreakNode(previous) && !/\s$/.test(previous.getTextContent());
  }
  return false;
}

/** The selected part of the prompt as message content, with partial words cut where the selection ends. */
function $selectionDocNodes(selection: RangeSelection): ComposerDocNode[] {
  const [start, end] = selection.isBackward()
    ? [selection.focus, selection.anchor]
    : [selection.anchor, selection.focus];
  const out: ComposerDocNode[] = [];
  for (const node of selection.getNodes()) {
    if ($isMentionNode(node)) {
      const mention = node.getMention();
      out.push({ type: "mention", kind: mention.kind, ids: mention.ids, label: mention.label });
    } else if ($isImageChipNode(node)) {
      out.push({ type: "image", ...node.getImage() });
    } else if ($isLineBreakNode(node)) {
      out.push({ type: "text", text: "\n" });
    } else if ($isTextNode(node)) {
      let text = node.getTextContent();
      const from = node.is(start.getNode()) ? start.offset : 0;
      const to = node.is(end.getNode()) ? end.offset : text.length;
      text = text.slice(from, to);
      if (text) out.push({ type: "text", text });
    }
  }
  return out;
}

function serializeState(state: EditorState): { text: string; nodes: ComposerDocNode[] } {
  return state.read(() => {
    const text = $getRoot().getTextContent();
    const nodes: ComposerDocNode[] = [];
    const visit = (node: ReturnType<typeof $getRoot>) => {
      const children = node.getChildren();
      for (const [index, child] of children.entries()) {
        if ($isMentionNode(child)) {
          const mention = child.getMention();
          nodes.push({ type: "mention", kind: mention.kind, ids: mention.ids, label: mention.label });
        } else if ($isImageChipNode(child)) {
          nodes.push({ type: "image", ...child.getImage() });
        } else if ("getTextContent" in child && child.getType() === "text") {
          const value = child.getTextContent();
          if (value) nodes.push({ type: "text", text: value });
        } else if ("getChildren" in child) {
          visit(child as ReturnType<typeof $getRoot>);
          if ($isElementNode(child) && !child.isInline() && index < children.length - 1) {
            nodes.push({ type: "text", text: "\n\n" });
          }
        } else {
          const value = child.getTextContent();
          if (value) nodes.push({ type: "text", text: value });
        }
      }
    };
    visit($getRoot());
    if (nodes.length === 0 && text) nodes.push({ type: "text", text });
    return { text, nodes };
  });
}

function BindingPlugin({
  disabled,
  focusRequest,
  mentionItems,
  getMentionItems,
  slashItems,
  browsingHistory,
  onSend,
  onSlashAction,
  onHistory,
  onMenu,
  onPasteFiles,
  onPasteMessage,
  imageFor,
}: {
  disabled?: boolean;
  focusRequest?: object | null;
  mentionItems: MentionItem[];
  getMentionItems?: (query: string) => MentionItem[];
  slashItems: SlashItem[];
  browsingHistory?: boolean;
  onSend: () => void;
  onSlashAction: (action: "issues" | "model" | "effort", item: { insert: string }) => void;
  onHistory: (direction: "backward" | "forward") => boolean;
  onMenu: (open: boolean, kind: "mention" | "slash" | null, items: ComposerCommandMenuItem[]) => void;
  onPasteFiles: ComposerPromptEditorProps["onPasteFiles"];
  onPasteMessage: ComposerPromptEditorProps["onPasteMessage"];
  imageFor: ComposerPromptEditorProps["imageFor"];
}) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    const unregisterPaste = editor.registerCommand(
      PASTE_COMMAND,
      (event) => {
        const data = "clipboardData" in event ? event.clipboardData : null;
        const message = readMessageClipboard(data);
        if (message) {
          event.preventDefault();
          onPasteMessage(message);
          return true;
        }
        const files = filesFromClipboard(data);
        if (files.length === 0) return false;
        event.preventDefault();
        const selection = $getSelection();
        // Successful chip insertion replaces the selection; rejected pictures leave it intact.
        onPasteFiles(files, $isRangeSelection(selection) && !selection.isCollapsed());
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
    // Copying words that hold chips keeps the chips, pictures included, for pasting back here.
    const copySelection = (event: ClipboardEvent | KeyboardEvent | null, cut: boolean) => {
      if (!event || !("clipboardData" in event) || !event.clipboardData) return false;
      const clipboard = event.clipboardData;
      const parts = (() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection) || selection.isCollapsed()) return null;
        const nodes = $selectionDocNodes(selection);
        if (!nodes.some((node) => node.type !== "text")) return null;
        const images = nodes.flatMap((node) => {
          if (node.type !== "image") return [];
          const image = imageFor(node.id);
          return image ? [image] : [];
        });
        return serializeComposerDocClean(nodes, images);
      })();
      if (!parts) return false;
      event.preventDefault();
      setMessageClipboardData(clipboard, parts);
      if (cut) {
        editor.update(() => {
          const selection = $getSelection();
          if ($isRangeSelection(selection)) selection.removeText();
        });
      }
      return true;
    };
    const unregisterCopy = editor.registerCommand(COPY_COMMAND, (event) => copySelection(event, false), COMMAND_PRIORITY_HIGH);
    const unregisterCut = editor.registerCommand(CUT_COMMAND, (event) => copySelection(event, true), COMMAND_PRIORITY_HIGH);
    return () => {
      unregisterPaste();
      unregisterCopy();
      unregisterCut();
    };
  }, [editor, imageFor, onPasteFiles, onPasteMessage]);

  useEffect(() => {
    editor.setEditable(!disabled);
  }, [disabled, editor]);

  useEffect(() => {
    if (!focusRequest || disabled) return;
    document.exitPointerLock?.();
    editor.focus();
  }, [disabled, editor, focusRequest]);

  useEffect(() => {
    const onFocus = () => {
      const root = editor.getRootElement();
      if (!disabled && root && !root.closest("[inert]")) editor.focus();
    };
    window.addEventListener(FOCUS_COMPOSER_EVENT, onFocus);
    return () => window.removeEventListener(FOCUS_COMPOSER_EVENT, onFocus);
  }, [disabled, editor]);

  useEffect(() => {
    const unregisterEnter = editor.registerCommand(
      KEY_ENTER_COMMAND,
      (event) => {
        const action = composerEnterAction({
          key: "Enter",
          shiftKey: Boolean(event?.shiftKey),
          isComposing: Boolean(event && "isComposing" in event && event.isComposing),
        });
        if (action === "send") {
          event?.preventDefault();
          if (!disabled) onSend();
          return true;
        }
        return false;
      },
      COMMAND_PRIORITY_HIGH,
    );
    const unregisterUp = editor.registerCommand(
      KEY_ARROW_UP_COMMAND,
      (event) => {
        const shortcut = composerShortcutAction({
          key: "ArrowUp",
          shiftKey: false,
          isEmpty: $getRoot().getTextContent().trim().length === 0,
          browsingHistory,
        });
        if (shortcut === "history-back") {
          event?.preventDefault();
          return onHistory("backward");
        }
        return false;
      },
      COMMAND_PRIORITY_HIGH,
    );
    const unregisterDown = editor.registerCommand(
      KEY_ARROW_DOWN_COMMAND,
      (event) => {
        const shortcut = composerShortcutAction({
          key: "ArrowDown",
          shiftKey: false,
          browsingHistory,
        });
        if (shortcut === "history-forward") {
          event?.preventDefault();
          return onHistory("forward");
        }
        return false;
      },
      COMMAND_PRIORITY_HIGH,
    );
    return () => {
      unregisterEnter();
      unregisterUp();
      unregisterDown();
    };
  }, [browsingHistory, disabled, editor, onHistory, onSend]);

  const refreshMenu = useCallback(() => {
    editor.getEditorState().read(() => {
      const trigger = $triggerAtCaret()?.trigger;
      if (!trigger) {
        onMenu(false, null, []);
        return;
      }
      if (trigger.kind === "mention") {
        const q = trigger.query.toLowerCase();
        const items = (getMentionItems ? getMentionItems(trigger.query) : mentionItems)
          .filter(
            (item) =>
              item.label.toLowerCase().includes(q) ||
              item.hint.toLowerCase().includes(q),
          )
          .map((item) => ({
            id: item.id,
            label: item.label,
            hint: item.hint,
            kind: item.kind,
            ids: item.ids,
          }));
        onMenu(true, "mention", items);
        return;
      }
      const q = trigger.query.toLowerCase();
      const items = slashItems
        .filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            item.id.toLowerCase().includes(q),
        )
        .map((item) => ({ id: item.id, label: item.label, hint: item.hint }));
      onMenu(true, "slash", items);
    });
  }, [editor, getMentionItems, mentionItems, onMenu, slashItems]);

  useEffect(() => editor.registerUpdateListener(refreshMenu), [editor, refreshMenu]);

  const insertMention = useCallback(
    (item: MentionItem) => {
      editor.update(() => {
        if ($triggerAtCaret()?.trigger.kind !== "mention") return;
        $replaceTrigger([
          $createMentionNode({ kind: item.kind, ids: item.ids, label: item.label }),
          $createTextNode(" "),
        ]);
      });
      onMenu(false, null, []);
    },
    [editor, onMenu],
  );

  const insertSlash = useCallback(
    (item: SlashItem) => {
      if (item.action === "model" || item.action === "effort" || item.action === "issues") {
        onSlashAction(item.action, { insert: item.insert });
        onMenu(false, null, []);
        return;
      }
      editor.update(() => {
        $replaceTrigger($docToLexicalNodes([{ type: "text", text: item.insert }]));
      });
      onMenu(false, null, []);
    },
    [editor, onMenu, onSlashAction],
  );

  return (
    <MenuBridge
      mentionItems={mentionItems}
      slashItems={slashItems}
      insertMention={insertMention}
      insertSlash={insertSlash}
      onEscape={() => onMenu(false, null, [])}
    />
  );
}

function MenuBridge({
  mentionItems,
  slashItems,
  insertMention,
  insertSlash,
  onEscape,
}: {
  mentionItems: MentionItem[];
  slashItems: SlashItem[];
  insertMention: (item: MentionItem) => void;
  insertSlash: (item: SlashItem) => void;
  onEscape: () => void;
}) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    return editor.registerCommand(
      KEY_ESCAPE_COMMAND,
      () => {
        onEscape();
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
  }, [editor, onEscape]);
  useEffect(() => {
    return editor.registerCommand(
      KEY_TAB_COMMAND,
      () => false,
      COMMAND_PRIORITY_HIGH,
    );
  }, [editor]);
  void mentionItems;
  void slashItems;
  void insertMention;
  void insertSlash;
  return null;
}

export const ComposerPromptEditor = forwardRef<ComposerPromptEditorHandle, ComposerPromptEditorProps>(
  function ComposerPromptEditor(props, ref) {
    const editorRef = useRef<ReturnType<typeof useLexicalComposerContext>[0] | null>(null);
    const [menu, setMenu] = useState<{
      open: boolean;
      kind: "mention" | "slash" | null;
      items: ComposerCommandMenuItem[];
      activeId: string | null;
    }>({ open: false, kind: null, items: [], activeId: null });

    const initialConfig = useMemo(
      () => ({
        namespace: "hearth-composer",
        nodes: [MentionNode, ImageChipNode],
        onError(error: Error) {
          console.error(error);
        },
        editable: !props.disabled,
        theme: { paragraph: "m-0" },
        editorState: props.initialNodes?.length
          ? () => $resetToDoc(props.initialNodes ?? [])
          : props.initialText
            ? () => $resetToDoc([{ type: "text", text: props.initialText ?? "" }])
            : undefined,
      }),
      // Mount once per thread paint.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [],
    );

    useImperativeHandle(ref, () => ({
      serialize() {
        const editor = editorRef.current;
        if (!editor) return props.initialText ? [{ type: "text", text: props.initialText }] : [];
        return serializeState(editor.getEditorState()).nodes;
      },
      getText() {
        const editor = editorRef.current;
        if (!editor) return props.initialText ?? "";
        return editor.getEditorState().read(() => $getRoot().getTextContent());
      },
      setText(text: string) {
        editorRef.current?.update(() => $resetToDoc([{ type: "text", text }]));
      },
      clear() {
        this.setText("");
      },
      focus() {
        editorRef.current?.focus();
      },
      hasProse() {
        const editor = editorRef.current;
        if (!editor) return Boolean(props.initialText?.trim());
        return composerDocHasProse(serializeState(editor.getEditorState()).nodes);
      },
      insertImages(images) {
        if (images.length === 0) return;
        editorRef.current?.update(() => {
          const nodes: LexicalNode[] = [];
          if ($caretTouchesWord()) nodes.push($createTextNode(" "));
          for (const image of images) {
            nodes.push($createImageChipNode(image), $createTextNode(" "));
          }
          $insertAtCaret(nodes);
        });
      },
      insertDoc(doc) {
        editorRef.current?.update(() => $insertAtCaret($docToLexicalNodes(doc)));
      },
      removeImage(id) {
        editorRef.current?.update(() => {
          const visit = (node: LexicalNode) => {
            if ($isImageChipNode(node) && node.getImage().id === id) {
              const next = node.getNextSibling();
              if ($isTextNode(next) && next.getTextContent().startsWith(" ")) {
                const rest = next.getTextContent().slice(1);
                if (rest) next.setTextContent(rest);
                else next.remove();
              }
              node.remove();
              return;
            }
            if ($isElementNode(node)) for (const child of node.getChildren()) visit(child);
          };
          visit($getRoot());
        });
      },
    }));

    const onSelectMenu = (item: ComposerCommandMenuItem) => {
      if (menu.kind === "mention") {
        const { kind, ids, label } = item;
        if (kind && ids) {
          editorRef.current?.update(() => {
            $replaceTrigger([
              $createMentionNode({ kind, ids, label }),
              $createTextNode(" "),
            ]);
          });
        }
      } else {
        const found = props.slashItems.find((row) => row.id === item.id);
        if (found) props.onSlashAction((found.action as "issues" | "model" | "effort") ?? "issues", found);
      }
      setMenu({ open: false, kind: null, items: [], activeId: null });
    };

    return (
      <LexicalComposer initialConfig={initialConfig}>
        <EditorCapture onReady={(editor) => { editorRef.current = editor; }} />
        <div className={props.compact ? "relative py-1.5" : "relative px-3 py-2"}>
          <PlainTextPlugin
            contentEditable={
              <ContentEditable
                aria-label="Message Hearth"
                className={`hearth-overlay-scroll w-full overflow-y-auto bg-transparent text-sm leading-relaxed break-words outline-none ${props.compact ? "max-h-32 min-h-10" : "max-h-40 min-h-12"}`}
                data-hearth-composer-editor
              />
            }
            placeholder={
              <div className={`pointer-events-none absolute text-sm text-muted-foreground ${props.compact ? "inset-x-0 top-1.5" : "inset-x-3 top-2"}`}>
                {props.placeholder}
              </div>
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
          {menu.open ? (
            <div className="absolute inset-x-2 bottom-full z-30 mb-1">
              <ComposerCommandMenu
                items={menu.items}
                triggerKind={menu.kind}
                activeItemId={menu.activeId}
                onHighlightedItemChange={(id) => setMenu((current) => ({ ...current, activeId: id }))}
                onSelect={onSelectMenu}
              />
            </div>
          ) : null}
        </div>
        <HistoryPlugin />
        <OnChangePlugin
          onChange={(state) => {
            const next = serializeState(state);
            props.onDocChange(next.text, next.nodes);
          }}
        />
        <BindingPlugin
          disabled={props.disabled}
          focusRequest={props.focusRequest}
          mentionItems={props.mentionItems}
          getMentionItems={props.getMentionItems}
          slashItems={props.slashItems}
          browsingHistory={props.browsingHistory}
          onSend={props.onSend}
          onSlashAction={props.onSlashAction}
          onHistory={props.onHistory}
          onPasteFiles={props.onPasteFiles}
          onPasteMessage={props.onPasteMessage}
          imageFor={props.imageFor}
          onMenu={(open, kind, items) =>
            setMenu({ open, kind, items, activeId: items[0]?.id ?? null })
          }
        />
      </LexicalComposer>
    );
  },
);

function EditorCapture({ onReady }: { onReady: (editor: ReturnType<typeof useLexicalComposerContext>[0]) => void }) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    onReady(editor);
  }, [editor, onReady]);
  return null;
}
