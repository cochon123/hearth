"use client";

import type { HearthModelInfo, UserInputPart } from "@/agent/contracts";
import { resolveStudioModel, type HearthProviderInfo, type StudioProviderId } from "@/agent/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { composerEnterAction, composerShortcutAction, isComposerComposing } from "@/editor/ai/composer-keys";
import { composerSlashSuggestions, hasHouseToChange, mentionSuggestions, type MentionItem } from "@/editor/ai/suggestions";
import { loadAiSettings, type AiSettings } from "@/editor/ai/settings";
import { composerConnectLabel } from "@/editor/panels/account-copy";
import { useEditorStore } from "@/editor/store";
import { useArrangement, useProfile } from "@/shell/LayoutProvider";
import "@hearth/words/chat";
import { useWords } from "@/words/use-words";
import { askAboutFindingsPrompt } from "@/core/validation";
import { ASK_ABOUT_FINDINGS_EVENT } from "@/editor/panels/ask-findings";
import { MentionChip } from "@/editor/chat/MentionChip";
import { pickInWalkthrough } from "@/explore/pick";
import { captureExploreView, useExploreStore } from "@/explore/store";
import { PaperclipIcon, XIcon } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  attachmentHint,
  filesFromClipboard,
  filesFromDataTransfer,
  MAX_ATTACHMENTS,
  mimeForImageFile,
  prepareImageAttachments,
  uploadFileAttachment,
  type PreparedImage,
} from "./attachments";
import { composerActionState } from "./composer-actions";
import { EMPTY_SENT_HISTORY, useComposerDraftStore, type DraftFile, type DraftImage } from "./composerDraftStore";
import {
  composerDocProse,
  composerHasSendableContent,
  serializeComposerDocClean,
  type ComposerDocNode,
} from "./composer-logic";
import { ComposerImagesContext } from "./ImageChipNode";
import {
  stepComposerPromptHistory,
  type ComposerPromptHistoryPosition,
} from "./composerPromptHistory";
import {
  ExpandedImagePreview,
  useImagePreview,
  type ExpandedImagePreviewState,
} from "@/editor/chat/image/ExpandedImagePreview";
import { ComposerImageThumbnail } from "./ComposerImageThumbnail";
import { AttachmentIcon } from "./AttachmentIcon";
import { ComposerPrimaryActions } from "./ComposerPrimaryActions";
import { captureViewPart, shouldCaptureView } from "./explore-view";
import { ExploreViewChip } from "./ExploreViewChip";
import type { ComposerPromptEditorHandle } from "./ComposerPromptEditor";
import { EffortPicker } from "./EffortPicker";
import { coerceEffort, effortsForPicker, modelById, visibleEfforts } from "./model-picker";
import { ModelPicker } from "./ModelPicker";
import { glowRunFor } from "./glow-run";
import { usePromptStashStore } from "./promptStashStore";

/** Matches the hero above it: an empty lot asks for a house, not a change. */
const PLACEHOLDER = { change: "Ask Hearth to change the house…", start: "Describe the house you have in mind…" };
const EMPTY_MENTION_ITEMS: MentionItem[] = [];

interface ComposerAuth {
  authenticated: boolean;
  authMethod: "chatgpt" | "api-key" | "none";
  partnerLabel?: string;
  /** The AI has not answered yet: wait calmly instead of asking for a sign-in. */
  connecting?: boolean;
}

interface ComposerSurfaceProps {
  threadId: string;
  running: boolean;
  stopping: boolean;
  blockingQuestion: boolean;
  models: HearthModelInfo[];
  providers: HearthProviderInfo[];
  settings: AiSettings;
  onSettings: (next: AiSettings) => void;
  onSend: (parts: UserInputPart[]) => void;
  onSteer: (parts: UserInputPart[]) => void;
  onStop: () => void;
  onLogin: () => void;
  onRefreshProvider: (provider: StudioProviderId) => void;
  onConnectProvider: (provider: StudioProviderId) => void;
  auth: ComposerAuth;
  rehearsal: boolean;
  selectionId?: string;
  selectionCount: number;
  selectionLabel: string;
  variant?: "hero" | "docked" | "floating";
  focusRequest?: object | null;
  lockedProvider?: StudioProviderId | null;
  preserveSelectedModel?: boolean;
}

function newAttachmentId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID?.() ?? Math.random().toString(36).slice(2, 10)}`;
}

function toDraftImage(image: PreparedImage): DraftImage {
  return {
    id: image.id,
    name: image.name,
    mime: image.mime,
    dataUrl: image.dataUrl,
    bytes: image.bytes,
  };
}

function ComposerFallbackTextarea({
  value,
  disabled,
  placeholder,
  onChange,
  onSend,
  focusRequest,
  compact = false,
}: {
  value: string;
  compact?: boolean;
  focusRequest?: object | null;
  disabled?: boolean;
  placeholder: string;
  onChange: (value: string) => void;
  onSend: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const w = useWords();
  useEffect(() => {
    if (focusRequest && !disabled) ref.current?.focus({ preventScroll: true });
  }, [focusRequest, disabled]);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const action = composerEnterAction({
      key: event.key,
      shiftKey: event.shiftKey,
      isComposing: event.nativeEvent.isComposing,
      keyCode: event.nativeEvent.keyCode,
      nativeEvent: event.nativeEvent,
    });
    if (action === "ignore") return;
    if (action === "send") {
      event.preventDefault();
      onSend();
    }
  };
  return (
    <textarea
      ref={ref}
      aria-label={w.t("chat:composer.message")}
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      rows={2}
      className={`w-full resize-none bg-transparent text-sm leading-relaxed outline-none placeholder:text-muted-foreground ${compact ? "min-h-10 py-1.5" : "min-h-12 px-3 py-2"}`}
    />
  );
}

export function ComposerSurface({
  threadId,
  running,
  stopping,
  blockingQuestion,
  models,
  providers,
  settings,
  onSettings,
  onSend,
  onSteer,
  onStop,
  onLogin,
  onRefreshProvider,
  onConnectProvider,
  auth,
  rehearsal,
  selectionId,
  selectionCount,
  selectionLabel,
  variant = "docked",
  focusRequest,
  lockedProvider = null,
  preserveSelectedModel = false,
}: ComposerSurfaceProps) {
  // House data is read when a mention or plan-check action is requested.
  // Background design changes must not re-render the text input.
  const houseSelection = useEditorStore((s) => s.selection);
  const selection = useMemo(() => selectionId ? [selectionId] : houseSelection, [selectionId, houseSelection]);
  // A yes/no slice: it only flips when the first wall or room appears.
  const houseToChange = useEditorStore((s) => hasHouseToChange(s.model));

  const draft = useComposerDraftStore((s) => s.drafts[threadId]);
  const setDraft = useComposerDraftStore((s) => s.setDraft);
  const clearDraft = useComposerDraftStore((s) => s.clearDraft);
  const rememberSent = useComposerDraftStore((s) => s.rememberSent);
  const sentHistory = useComposerDraftStore((s) => s.sentHistory[threadId] ?? EMPTY_SENT_HISTORY);
  const stash = usePromptStashStore((s) => s.stash);
  const restoreLatest = usePromptStashStore((s) => s.restoreLatest);
  const stashCount = usePromptStashStore((s) => s.entries.length);

  const [PromptEditor, setPromptEditor] = useState<typeof import("./ComposerPromptEditor").ComposerPromptEditor | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const openSharedPreview = useImagePreview();
  const [localPreview, setLocalPreview] = useState<ExpandedImagePreviewState | null>(null);
  const [docNodes, setDocNodes] = useState<ComposerDocNode[]>([]);
  const [historyPos, setHistoryPos] = useState<ComposerPromptHistoryPosition | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ComposerPromptEditorHandle | null>(null);
  const activeThreadRef = useRef(threadId);
  const fileRef = useRef<HTMLInputElement>(null);
  const capturingView = useRef(false);

  const text = draft?.text ?? "";
  const images = useMemo(() => draft?.images ?? [], [draft?.images]);
  const files = useMemo(() => draft?.files ?? [], [draft?.files]);
  const [uploading, setUploading] = useState(false);
  const includeSelection = draft?.includeSelection ?? true;
  const connected = auth.authenticated;
  const disabled = blockingQuestion || !connected;
  const arrangement = useArrangement();
  const { attachView, controlLabels } = useProfile();
  const w = useWords();
  const selectionKey = JSON.stringify(selection);
  const lastSelectionRef = useRef({ threadId, selectionKey });

  useEffect(() => { activeThreadRef.current = threadId; }, [threadId]);

  useEffect(() => {
    const previous = lastSelectionRef.current;
    if (previous.threadId === threadId && previous.selectionKey === selectionKey) return;
    lastSelectionRef.current = { threadId, selectionKey };
    if (draft?.includeSelection === false) {
      setDraft(threadId, { includeSelection: true });
    }
  }, [draft?.includeSelection, selectionKey, setDraft, threadId]);

  useEffect(() => {
    let cancelled = false;
    void import("./ComposerPromptEditor").then((mod) => {
      if (!cancelled) setPromptEditor(() => mod.ComposerPromptEditor);
    });
    return () => { cancelled = true; };
  }, []);

  const selectedModel = modelById(models, settings.model);
  const efforts = visibleEfforts(effortsForPicker(models, settings.model, settings.effort), settings.effort, settings.topEffort);
  useEffect(() => {
    const nextEffort = coerceEffort(selectedModel, settings.effort);
    if (nextEffort !== settings.effort) patchSettings({ effort: nextEffort });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.model, selectedModel?.id]);

  const getMentionItems = useCallback((query: string) => {
    const { model, selection } = useEditorStore.getState();
    return mentionSuggestions({
      token: `@${query}`,
      model,
      selectionIds: selection,
    });
  }, []);
  const slashItems = useMemo(() => composerSlashSuggestions("/"), []);

  const hasContent = composerHasSendableContent({
    text,
    mentionCount: docNodes.filter((node) => node.type === "mention").length,
    imageCount: images.length + files.length,
  });
  const action = composerActionState({
    running,
    blockingQuestion,
    hasSendableContent: hasContent,
  });

  function patchSettings(patch: Partial<AiSettings>) {
    const current = loadAiSettings();
    const next = { ...current, ...settings, ...patch };
    if (preserveSelectedModel) next.model = current.model;
    onSettings(next);
  }

  const updateText = useCallback(
    (next: string, nodes?: ComposerDocNode[]) => {
      setDraft(threadId, nodes ? { text: next, nodes } : { text: next, nodes: undefined });
      if (nodes) setDocNodes(nodes);
      setHistoryPos((pos) => (pos && pos.recalled === next ? pos : null));
    },
    [setDraft, threadId],
  );

  useEffect(() => {
    const onAsk = (event: Event) => {
      const prompt = (event as CustomEvent<{ prompt?: string }>).detail?.prompt;
      if (!prompt) return;
      updateText(prompt);
      editorRef.current?.setText(prompt);
    };
    window.addEventListener(ASK_ABOUT_FINDINGS_EVENT, onAsk);
    return () => window.removeEventListener(ASK_ABOUT_FINDINGS_EVENT, onAsk);
  }, [updateText]);

  const addImages = useCallback(
    async (files: File[]): Promise<DraftImage[]> => {
      if (files.length === 0) return [];
      const { images: next, rejected } = await prepareImageAttachments(files, images.length);
      const added = next.map(toDraftImage);
      if (added.length > 0) {
        const current = useComposerDraftStore.getState().getDraft(threadId).images;
        setDraft(threadId, { images: [...current, ...added] });
      }
      if (rejected[0]) setHint(attachmentHint(rejected[0].reason));
      else setHint(null);
      return added;
    },
    [images, setDraft, threadId],
  );

  /**
   * Pictures added while the prompt already has words also get a chip at the caret, so the
   * person can say where each one belongs; pictures added to an empty prompt only sit above it.
   */
  const addAttachments = useCallback(async (incoming: File[], placement: "auto" | "chips" = "auto") => {
    if (incoming.length === 0 || uploading) return;
    // Read before the awaits below: the prompt may change while pictures are prepared.
    const chips = placement === "chips" || (editorRef.current?.hasProse() ?? false);
    const remaining = Math.max(0, MAX_ATTACHMENTS - images.length - files.length);
    if (incoming.length > remaining) {
      setHint(`You can attach up to ${MAX_ATTACHMENTS} items.`);
      if (remaining === 0) return;
    }
    setUploading(true);
    try {
      const accepted = incoming.slice(0, remaining);
      const pictures = accepted.filter((file) => mimeForImageFile(file));
      const other = accepted.filter((file) => !mimeForImageFile(file));
      if (pictures.length) {
        const added = await addImages(pictures);
        if (chips && activeThreadRef.current === threadId) {
          editorRef.current?.insertImages(added.map(({ id, name, bytes }) => ({ id, name, bytes })));
        }
      }
      const uploaded: DraftFile[] = [];
      for (const file of other) {
        try {
          const result = await uploadFileAttachment(file);
          uploaded.push({ id: crypto.randomUUID(), ...result });
        } catch (error) {
          setHint(error instanceof Error ? error.message : "Could not add that attachment.");
        }
      }
      if (uploaded.length) {
        const current = useComposerDraftStore.getState().getDraft(threadId).files ?? [];
        setDraft(threadId, { files: [...current, ...uploaded] });
      }
    } catch {
      setHint("Could not add that attachment.");
    } finally {
      setUploading(false);
    }
  }, [addImages, files.length, images.length, setDraft, threadId, uploading]);

  const removeImage = useCallback(
    (id: string) => {
      setDraft(threadId, { images: images.filter((image) => image.id !== id) });
      editorRef.current?.removeImage(id);
    },
    [images, setDraft, threadId],
  );

  const imageFor = useCallback(
    (id: string) => {
      const image = useComposerDraftStore.getState().getDraft(threadId).images.find((item) => item.id === id);
      return image ? { type: "image" as const, ...image } : undefined;
    },
    [threadId],
  );

  const openImagePreview = useCallback(
    (index: number) => {
      const next = {
        images: images.map((item) => ({ src: item.dataUrl, name: item.name })),
        index,
      };
      if (openSharedPreview) openSharedPreview(next);
      else setLocalPreview(next);
    },
    [images, openSharedPreview],
  );

  const chipImages = useMemo(
    () => ({
      sourceFor: (id: string) => images.find((image) => image.id === id)?.dataUrl,
      open: (id: string) => {
        const index = images.findIndex((image) => image.id === id);
        if (index >= 0) openImagePreview(index);
      },
    }),
    [images, openImagePreview],
  );

  const onPasteFiles = useCallback(
    (pasted: File[], replacedSelection: boolean) => {
      void addAttachments(pasted, replacedSelection ? "chips" : "auto");
    },
    [addAttachments],
  );

  /** A message copied from Hearth comes back with its pictures, chips where they were. */
  const onPasteMessage = useCallback(
    (parts: UserInputPart[]) => {
      const current = useComposerDraftStore.getState().getDraft(threadId);
      let room = Math.max(0, MAX_ATTACHMENTS - current.images.length - current.files.length);
      let dropped = false;
      const addedImages: DraftImage[] = [];
      const addedFiles: DraftFile[] = [];
      const doc: ComposerDocNode[] = [];
      for (const part of parts) {
        if (part.type === "text") {
          doc.push({ type: "text", text: part.text });
        } else if (part.type === "mention") {
          doc.push({ type: "mention", kind: part.kind, ids: part.ids, label: part.label });
        } else if (room === 0) {
          dropped = true;
        } else if (part.type === "image") {
          room -= 1;
          const image: DraftImage = {
            id: newAttachmentId("img"),
            name: part.name,
            mime: part.mime,
            dataUrl: part.dataUrl,
            bytes: part.bytes,
          };
          addedImages.push(image);
          if (part.inline) doc.push({ type: "image", id: image.id, name: image.name, bytes: image.bytes });
        } else {
          room -= 1;
          addedFiles.push({ id: newAttachmentId("file"), name: part.name, path: part.path, bytes: part.bytes });
        }
      }
      if (addedImages.length > 0 || addedFiles.length > 0) {
        setDraft(threadId, {
          images: [...current.images, ...addedImages],
          files: [...current.files, ...addedFiles],
        });
      }
      editorRef.current?.insertDoc(doc);
      setHint(dropped ? `You can attach up to ${MAX_ATTACHMENTS} items.` : null);
    },
    [setDraft, threadId],
  );

  const removeFile = useCallback((id: string) => {
    setDraft(threadId, { files: files.filter((file) => file.id !== id) });
  }, [files, setDraft, threadId]);

  const buildParts = useCallback((): UserInputPart[] => {
    const nodes = editorRef.current?.serialize() ?? docNodes;
    const fallback: ComposerDocNode[] = nodes.length > 0 ? nodes : [{ type: "text", text }];
    const imageParts = images.map((image) => ({ type: "image" as const, ...image }));
    const selectionPart =
      includeSelection && selectionCount > 0
        ? { ids: selection, label: selectionLabel || w.t("chat:composer.selected", { count: selectionCount }) }
        : null;
    return [...serializeComposerDocClean(fallback, imageParts, selectionPart), ...files.map((file) => ({ type: "file" as const, name: file.name, path: file.path, bytes: file.bytes }))];
  }, [docNodes, files, images, includeSelection, selection, selectionCount, selectionLabel, text, w]);

  const submit = useCallback(
    (mode: "send" | "steer") => {
      if (blockingQuestion || uploading) return;
      if (!connected) {
        onLogin();
        return;
      }
      const parts = buildParts();
      const sendable = parts.some(
        (part) =>
          (part.type === "text" && part.text.trim()) ||
          part.type === "image" ||
          part.type === "file" ||
          part.type === "mention",
      );
      if (!sendable) return;
      const prose = composerDocProse(editorRef.current?.serialize() ?? docNodes) || text;
      const send = (outgoing: UserInputPart[]) => {
        rememberSent(threadId, prose.trim());
        if (mode === "steer" && running) onSteer(outgoing);
        else onSend(outgoing);
        clearDraft(threadId);
        editorRef.current?.clear();
        setDocNodes([]);
        setHistoryPos(null);
      };
      // Walking through the house: Hearth gets a picture of what the person sees, if it is ready in a blink.
      // Where it always goes, there is no switch for it: Hearth always sees the room being talked about.
      const includeView = attachView === "always" || useExploreStore.getState().includeView;
      if (!shouldCaptureView(useEditorStore.getState().viewMode, includeView)) {
        send(parts);
        return;
      }
      if (capturingView.current) return;
      capturingView.current = true;
      void captureViewPart(captureExploreView).then((view) => {
        capturingView.current = false;
        send(view ? [...parts, view] : parts);
      });
    },
    [
      blockingQuestion,
      uploading,
      attachView,
      buildParts,
      clearDraft,
      connected,
      docNodes,
      onLogin,
      onSend,
      onSteer,
      rememberSent,
      running,
      text,
      threadId,
    ],
  );

  const onHistory = useCallback(
    (direction: "backward" | "forward") => {
      const current = editorRef.current?.getText() ?? text;
      const step = stepComposerPromptHistory({
        direction,
        entries: sentHistory,
        position: historyPos,
        currentPrompt: current,
      });
      if (!step) return false;
      setHistoryPos(step.position);
      updateText(step.prompt);
      editorRef.current?.setText(step.prompt);
      return true;
    },
    [historyPos, sentHistory, text, updateText],
  );

  const onSlashAction = useCallback(
    (actionId: "issues" | "model" | "effort") => {
      if (actionId === "model") {
        setModelOpen(true);
        return;
      }
      if (actionId === "effort") {
        setEffortOpen(true);
        return;
      }
      const next = askAboutFindingsPrompt(useEditorStore.getState().issues);
      updateText(next);
      editorRef.current?.setText(next);
    },
    [updateText],
  );

  const restoreStash = useCallback(() => {
    const entry = restoreLatest();
    if (!entry) return;
    updateText(entry.prompt);
    editorRef.current?.setText(entry.prompt);
    setDraft(threadId, { images: entry.images, files: entry.files ?? [] });
  }, [restoreLatest, setDraft, threadId, updateText]);

  const stashCurrent = useCallback(() => {
    const prompt = editorRef.current?.getText() ?? text;
    if (!prompt.trim() && images.length === 0 && files.length === 0) {
      restoreStash();
      return;
    }
    stash({ prompt, images, files });
    clearDraft(threadId);
    editorRef.current?.clear();
    setDocNodes([]);
  }, [clearDraft, files, images, stash, text, threadId, restoreStash]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isComposerComposing(event)) return;
      const target = event.target;
      if (target instanceof Node && shellRef.current && !shellRef.current.contains(target)) return;
      const shortcut = composerShortcutAction({
        key: event.key,
        shiftKey: event.shiftKey,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        isComposing: event.isComposing,
        keyCode: event.keyCode,
      });
      if (shortcut === "model") {
        event.preventDefault();
        setModelOpen(true);
      } else if (shortcut === "effort") {
        event.preventDefault();
        setEffortOpen(true);
      } else if (shortcut === "stash") {
        event.preventDefault();
        stashCurrent();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stashCurrent]);

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    void addAttachments(filesFromDataTransfer(event.dataTransfer));
  };

  const compact = variant === "floating";
  const placeholder = compact
    ? "What would you like to change?"
    : houseToChange ? PLACEHOLDER.change : PLACEHOLDER.start;
  const showSelectionChip = includeSelection && selectionCount > 0;
  // Picking in the walkthrough sends the next letters here; show where they will land.
  const beckoning = Boolean(focusRequest) && !compact && !disabled;
  // Each new pick runs the light around once more.
  const glowRun = focusRequest ? glowRunFor(focusRequest) : 0;
  const showComposerStatus = !connected || (variant !== "floating" && (rehearsal || settings.rehearsal || stashCount > 0));

  return (
    <div
      ref={shellRef}
      data-slot="composer-shell"
      data-hearth-composer
      data-hearth-turn-running={running ? "true" : undefined}
      data-variant={variant}
      className="@container/composer relative isolate mx-auto w-full max-w-3xl"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      onPaste={(event) => {
        // The prompt editor handles its own pastes, chips included.
        if (PromptEditor && event.target instanceof Element && event.target.closest("[data-hearth-composer-editor]")) return;
        const files = filesFromClipboard(event.clipboardData);
        if (files.length === 0) return;
        event.preventDefault();
        void addAttachments(files);
      }}
    >
      <div
        data-slot="composer-host"
        className={compact ? "relative z-10" : "relative z-10 rounded-[22px] bg-card/75 shadow-[0_12px_28px_-18px_rgb(0_0_0/40%)] ring-1 ring-border backdrop-blur-xl"}
        data-dragging={dragging || undefined}
      >
        {beckoning ? (
          <span key={glowRun} aria-hidden data-hearth-composer-glow className="composer-glow" />
        ) : null}
        {showSelectionChip || images.length > 0 || files.length > 0 ? (
          <div className={`flex flex-wrap items-center gap-2 ${compact ? "pt-1" : "px-3 pt-3"}`}>
            {showSelectionChip ? (
              <MentionChip
                kind="selection"
                ids={selection}
                label={selectionLabel || w.t("chat:composer.selected", { count: selectionCount })}
                surface="composer"
                className="motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-150"
                trailing={
                  <Button
                    type="button"
                    variant="quiet"
                    size="icon-xs"
                    className="ml-0.5 size-5 shrink-0 pointer-coarse:size-touch"
                    label={w.t("chat:composer.removeSelection")}
                    familiar
                    onClick={() => {
                      if (compact) pickInWalkthrough(null);
                      else setDraft(threadId, { includeSelection: false });
                    }}
                  >
                    <XIcon />
                  </Button>
                }
              />
            ) : null}
            {images.map((image, index) => (
              <span key={image.id} className="relative inline-flex">
                <Button variant="plain"
                  type="button"
                  className="cursor-zoom-in overflow-hidden rounded-lg ring-1 ring-border"
                  onClick={() => openImagePreview(index)}
                  aria-label={w.t("chat:composer.viewImage", { name: image.name })}
                >
                  <ComposerImageThumbnail
                    src={image.dataUrl}
                    alt={image.name}
                    className="size-12 object-cover"
                  />
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="icon-xs"
                  className="absolute -top-1.5 -right-1.5 size-5 rounded-full pointer-coarse:size-touch"
                  label={w.t("chat:composer.remove", { name: image.name })}
                  familiar
                  onClick={() => removeImage(image.id)}
                >
                  <XIcon />
                </Button>
              </span>
            ))}
            {files.map((file) => (
              <span key={file.id} className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-background px-2 py-1 text-xs text-foreground" title={file.name}>
                <AttachmentIcon name={file.name} className="size-4 shrink-0 text-muted-foreground" />
                <span className="max-w-40 truncate">{file.name}</span>
                <Button type="button" variant="quiet" size="icon-xs" className="size-5 pointer-coarse:size-touch" label={w.t("chat:composer.remove", { name: file.name })} familiar onClick={() => removeFile(file.id)}>
                  <XIcon />
                </Button>
              </span>
            ))}
          </div>
        ) : null}

        {PromptEditor ? (
          <ComposerImagesContext.Provider value={chipImages}>
            <PromptEditor
              key={threadId}
              ref={editorRef}
              focusRequest={focusRequest}
              disabled={disabled}
              compact={compact}
              placeholder={placeholder}
              initialText={text}
              initialNodes={draft?.nodes}
              imageFor={imageFor}
              onPasteFiles={onPasteFiles}
              onPasteMessage={onPasteMessage}
              mentionItems={EMPTY_MENTION_ITEMS}
              getMentionItems={getMentionItems}
              slashItems={slashItems}
              browsingHistory={historyPos != null}
              onDocChange={(next, nodes) => updateText(next, nodes)}
              onSend={() => submit(running ? "steer" : "send")}
              onSlashAction={onSlashAction}
              onHistory={onHistory}
            />
          </ComposerImagesContext.Provider>
        ) : (
          <ComposerFallbackTextarea
            focusRequest={focusRequest}
            value={text}
            disabled={disabled}
            compact={compact}
            placeholder={placeholder}
            onChange={(next) => updateText(next)}
            onSend={() => submit(running ? "steer" : "send")}
          />
        )}

        {uploading ? <p className="px-3 pb-1 text-xs text-muted-foreground" role="status">{w.t("chat:composer.adding")}</p> : null}
        {hint ? <p className="px-3 pb-1 text-amber-700 text-xs dark:text-amber-400">{hint}</p> : null}

        <div className={compact ? "-ml-1 flex items-center gap-1 pt-1" : "flex items-center gap-1 px-2 pb-2"}>
          <input
            ref={fileRef}
            type="file"
            multiple
            // Simple's keyboard walk names every stop by the words on screen. This picker is opened by Attach, so it is not a stop of its own there.
            tabIndex={controlLabels === "always" ? -1 : undefined}
            className="sr-only"
            onChange={(event) => {
              void addAttachments([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            disabled={disabled || uploading}
            className={compact ? "size-7 text-muted-foreground" : undefined}
            label={w.t("chat:composer.attach")}
            familiar
            onClick={() => fileRef.current?.click()}
          >
            <PaperclipIcon />
          </Button>
          {arrangement.viewChip ? <ExploreViewChip disabled={disabled} /> : null}
          {variant !== "floating" && arrangement.modelPickers ? (
            <>
              <ModelPicker
                models={models}
                providers={providers}
                value={settings.model}
                open={modelOpen}
                onOpenChange={setModelOpen}
                disabled={blockingQuestion || running}
                lockedProvider={lockedProvider}
                onRefreshProvider={onRefreshProvider}
                onConnectProvider={onConnectProvider}
                onChange={(model) => {
                  if (lockedProvider && resolveStudioModel(model, models).provider !== lockedProvider) return;
                  const info = modelById(models, model);
                  patchSettings({ model, effort: coerceEffort(info, settings.effort) });
                }}
              />
              {connected ? (
                <EffortPicker
                  efforts={efforts}
                  value={settings.effort}
                  open={effortOpen}
                  onOpenChange={setEffortOpen}
                  disabled={disabled}
                  onChange={(effort) => patchSettings({ effort })}
                />
              ) : null}
            </>
          ) : null}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <ComposerPrimaryActions
              compact={compact}
              state={action}
              sendEnabled={hasContent && connected && !uploading}
              onSend={() => submit("send")}
              onSteer={() => submit("steer")}
              onStop={onStop}
              stopping={stopping}
            />
          </div>
        </div>

        {showComposerStatus ? (
          <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
            {!connected && auth.connecting ? (
              <p className="w-full px-1 py-1 text-xs text-muted-foreground" role="status" data-hearth-composer-connecting>
                {w.t("chat:composer.connecting")}
              </p>
            ) : null}
            {!connected && !auth.connecting ? (
              <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/60 px-3 py-2">
                <span className="text-xs text-muted-foreground">{w.t("chat:composer.needsAi")}</span>
                <Button type="button" size="sm" onClick={onLogin}>
                  {composerConnectLabel(auth.partnerLabel)}
                </Button>
              </div>
            ) : null}
            {rehearsal || settings.rehearsal ? (
              <Badge variant="outline" className="text-micro">
                {w.t("chat:composer.rehearsal")}
              </Badge>
            ) : null}
            {stashCount > 0 ? (
              <Button type="button" variant="link" size="xs" className="text-muted-foreground" onClick={restoreStash}>
                {w.t("chat:composer.restoreSaved")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {openSharedPreview ? null : (
        <ExpandedImagePreview
          preview={localPreview}
          onClose={() => setLocalPreview(null)}
          onIndexChange={(index) =>
            setLocalPreview((current) => (current ? { ...current, index } : current))
          }
        />
      )}
    </div>
  );
}
