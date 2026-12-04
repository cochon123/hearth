"use client";

import {
  CameraIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  LoaderCircleIcon,
  MoreHorizontalIcon,
  Redo2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import {
  Fragment,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ComposerImageThumbnail } from "@/editor/chat/composer/ComposerImageThumbnail";
import { AttachmentIcon } from "@/editor/chat/composer/AttachmentIcon";
import { useImagePreview } from "@/editor/chat/image/ExpandedImagePreview";
import { pictureTitle } from "@/editor/chat/image/picture-name";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { screenshotsFromResult } from "@/agent/tools/capture";
import { ChatMarkdown } from "@/editor/chat/markdown/ChatMarkdown";
import { MentionChip } from "@/editor/chat/MentionChip";
import { ImageChip } from "@/editor/chat/ImageChip";
import { messageClipboardText, writeMessageToClipboard } from "@/editor/chat/composer/message-clipboard";
import type { UserInputPart } from "@/agent/contracts";
import { usePrefersReducedMotion } from "@/editor/experience/motion";
import {
  BRING_IT_BACK,
  COPY_TO_CLIPBOARD,
  DOUBLE_CHECKING,
  EDIT_FROM_HERE,
  HIDE_STEP,
  HIDE_WORK,
  LOAD_EARLIER,
  MESSAGE_ACTIONS,
  RETRY_LABEL,
  SHOW_FULL_MESSAGE,
  SHOW_LESS,
  SHOW_STEP,
  SHOW_WORK,
  STEPS_REGION,
  THINKING,
  WORKING,
  changesOnThePlan,
  planCheckSummary,
  switchToLabel,
  workedFor,
} from "./copy";
import { formatClockTooltip, formatDayAwareClock, formatElapsedClock, formatWorkedDuration, isWallClockMs } from "./format";
import { shouldCollapseUserMessage, shouldFollowWorkGroupAppend, type DisplayRow } from "./MessagesTimeline.logic";
import { QuestionPanel } from "./QuestionPanel";
import { LONG_LABEL_CHARS, stepDetail } from "./step-detail";
import { LiveActivityRow, ThinkingIndicator } from "./ThreadStatusIndicators";
import { ThreadErrorBanner } from "./ThreadErrorBanner";
import { TimelineHandlersContext, useTimelineDisclosure, useTurnHovered, useTurnPointer, type TimelineRowHandlers } from "./timeline-context";
import type { TimelineRow, ToolRow } from "./types";
import { WorkingTimer } from "./WorkingTimer";
import "@hearth/words/chat";
import { useWords } from "@/words/use-words";
import { HearthWorkIcon, WorkToolGlyph, lucideForWorkGroup } from "./work-icons";
import { isCapacityError } from "@/agent/capacity";
import { useExploreStore } from "@/explore/store";
import { PanelCard } from "@/explore/ui/PanelsDock";

export type { TimelineRowHandlers } from "./timeline-context";

export const TimelineRowView = memo(function TimelineRowView({
  row,
  handlers: override,
}: {
  row: DisplayRow;
  /** Rows drawn inside another row (a turn sliding away) pass their own. */
  handlers?: TimelineRowHandlers;
}) {
  const shared = useContext(TimelineHandlersContext);
  const handlers = override ?? shared;
  const content = rowContent(row, handlers);
  // Steps of an opened "Worked for…" fold read as quiet history.
  if (row.foldedIn) {
    return (
      <div data-work-history="" data-folded-in={row.foldedIn}>
        {content}
      </div>
    );
  }
  return content;
});

function rowContent(row: DisplayRow, handlers: TimelineRowHandlers): ReactNode {
  switch (row.kind) {
    case "load-earlier":
      return <LoadEarlierRow onLoadEarlier={handlers.onLoadEarlier} />;
    case "user":
      return <UserRow row={row} handlers={handlers} />;
    case "assistant":
      return <AssistantRow row={row} inExpandedWork={Boolean(row.foldedIn)} />;
    case "thinking":
      return <ThinkingRow row={row} />;
    case "working":
      return <WorkingRow row={row} />;
    case "progress":
      return <ProgressRow row={row} />;
    case "work-group":
      return <WorkGroupRow row={row} handlers={handlers} />;
    case "tool-live":
      return <ToolLiveRow row={row} handlers={handlers} />;
    case "plan":
      return <PlanRow row={row} />;
    case "plan-check":
      return <PlanCheckRow row={row} />;
    case "panel":
      return <PanelRow row={row} />;
    case "question":
      return <QuestionPanel row={row} onAnswer={handlers.onAnswer} />;
    case "turn-footer":
      return <TurnFooterRow row={row} />;
    case "worked-summary":
      return <WorkedSummaryRow row={row} />;
    case "bring-back":
      return <BringBackRow row={row} handlers={handlers} />;
    case "error": {
      const capacity = isCapacityError(row.message, row.code);
      const switchTo = capacity && handlers.switchAtCapacity ? handlers.capacitySwitch : undefined;
      const onAction = switchTo
        ? handlers.onSwitchCapacity
        : handlers.onRetry;
      return (
        <div className="pb-2">
          <ThreadErrorBanner
            error={row.message}
            title={row.title}
            suggestion={row.suggestion}
            repeats={row.repeats}
            actionLabel={switchTo ? switchToLabel(switchTo.displayName) : RETRY_LABEL}
            onRetry={onAction ? () => onAction(row.turnId) : undefined}
          />
        </div>
      );
    }
  }
}

function LoadEarlierRow({ onLoadEarlier }: { onLoadEarlier?: () => void }) {
  return (
    <div className="mx-auto w-full max-w-3xl pb-2">
      <Button type="button" variant="quiet" size="xs" onClick={onLoadEarlier} disabled={!onLoadEarlier} className="w-full">
        {LOAD_EARLIER}
      </Button>
    </div>
  );
}

// T3 Code clips long messages to a fading block with a control to open them.
const COLLAPSED_USER_MESSAGE_FADE: CSSProperties = {
  WebkitMaskImage: "linear-gradient(to bottom, black calc(100% - 1.75rem), transparent)",
  maskImage: "linear-gradient(to bottom, black calc(100% - 1.75rem), transparent)",
};

const MESSAGE_META_TOOLTIP_CLASS =
  "pointer-events-none border bg-popover text-popover-foreground shadow-md";

function UserRow({
  row,
  handlers,
}: {
  row: Extract<TimelineRow, { kind: "user" }>;
  handlers: TimelineRowHandlers;
}) {
  const images = row.parts.filter((part) => part.type === "image");
  // Every picture shows above the words; the ones placed inside the words also show there as chips.
  const body = row.parts.filter((part) => part.type !== "image" || part.inline);
  const openPreview = useImagePreview();
  const w = useWords();
  const copyText = messageClipboardText(row.parts);
  const hasPictures = images.length > 0;
  const timestamp = isWallClockMs(row.atMs) ? formatDayAwareClock(row.atMs) : "";
  const canRevert =
    Boolean(handlers.onRevertTurn) && (!handlers.latestTurnId || handlers.latestTurnId === row.turnId);
  const { openDetailIds, onToggleDetail } = useTimelineDisclosure();
  const canCollapse = shouldCollapseUserMessage(copyText);
  const collapsed = canCollapse && !openDetailIds.has(row.id);
  return (
    <div
      data-timeline-kind="user"
      className="relative flex w-full flex-col items-end gap-1 px-1 py-1"
    >
      <div className="relative max-w-[min(36rem,80%)] min-w-0 overflow-x-clip rounded-2xl bg-message p-3 text-sm leading-relaxed break-words text-message-foreground">
        {images.length > 0 ? (
          <div className="mb-2 flex flex-wrap gap-2" data-image-gallery="">
            {images.map((part, index) => {
              const thumb = (
                <ComposerImageThumbnail
                  src={part.dataUrl}
                  alt={part.name}
                  className="h-16 w-16 rounded-md object-cover"
                />
              );
              if (!openPreview) {
                return <span key={`${part.name}:${index}`}>{thumb}</span>;
              }
              return (
                <Button variant="plain"
                  key={`${part.name}:${index}`}
                  type="button"
                  className="cursor-zoom-in overflow-hidden rounded-md ring-1 ring-border"
                  aria-label={w.t("chat:composer.viewImage", { name: pictureTitle(part.name) })}
                  onClick={() =>
                    openPreview({
                      images: images.map((item) => ({ src: item.dataUrl, name: item.name })),
                      index,
                    })
                  }
                >
                  {thumb}
                </Button>
              );
            })}
          </div>
        ) : null}
        {body.length > 0 ? (
          <div
            className={cn("min-w-0", collapsed && "max-h-44 overflow-hidden")}
            data-user-message-collapsed={collapsed ? "true" : undefined}
            style={collapsed ? COLLAPSED_USER_MESSAGE_FADE : undefined}
          >
            {body.map((part, index) => {
              if (part.type === "text") {
                return (
                  <span key={index} className="whitespace-pre-wrap">
                    {part.text}
                  </span>
                );
              }
              if (part.type === "file") {
                return <span key={index} className="my-1 inline-flex max-w-full items-center gap-1.5 rounded-md border border-current/15 px-2 py-1 text-xs"><AttachmentIcon name={part.name} className="size-3.5 shrink-0" /><span className="truncate">{part.name}</span></span>;
              }
              if (part.type === "image") {
                const imageIndex = images.indexOf(part);
                return (
                  <ImageChip
                    key={index}
                    src={part.dataUrl}
                    name={part.name}
                    bytes={part.bytes}
                    className="mx-0.5 my-0.5"
                    onOpen={
                      openPreview
                        ? () =>
                            openPreview({
                              images: images.map((item) => ({ src: item.dataUrl, name: item.name })),
                              index: imageIndex,
                            })
                        : undefined
                    }
                  />
                );
              }
              const interactive = part.ids.length > 0;
              return (
                <MentionChip
                  key={index}
                  kind={part.kind}
                  ids={part.ids}
                  label={part.label}
                  interactive={interactive}
                  className="mx-0.5 my-0.5"
                  onMouseEnter={interactive ? () => handlers.onHoverIds?.(part.ids) : undefined}
                  onMouseLeave={interactive ? () => handlers.onHoverIds?.(null) : undefined}
                  onClick={interactive ? () => handlers.onClickIds?.(part.ids) : undefined}
                />
              );
            })}
          </div>
        ) : null}
        {canCollapse ? (
          <Button
            type="button"
            variant="quiet"
            size="xs"
            aria-expanded={!collapsed}
            onClick={() => onToggleDetail(row.id)}
            className="-ms-0.5 mt-1.5"
          >
            {collapsed ? SHOW_FULL_MESSAGE : SHOW_LESS}
          </Button>
        ) : null}
      </div>
      <div
        data-user-meta=""
        className="flex w-full max-w-[min(36rem,80%)] min-h-8 items-center justify-end pe-1 text-xs tabular-nums transition-opacity duration-(--duration-quick) ease-out"
      >
        <div className="flex shrink-0 items-center gap-1 pointer-coarse:hidden">
          {timestamp ? (
            <Tooltip delayDuration={200}>
              <TooltipTrigger asChild>
                <p data-user-timestamp="" className="px-1 text-xs text-muted-foreground tabular-nums">
                  {timestamp}
                </p>
              </TooltipTrigger>
              <TooltipContent
                side="top"
                sideOffset={4}
                showArrow={false}
                className={MESSAGE_META_TOOLTIP_CLASS}
              >
                {formatClockTooltip(row.atMs)}
              </TooltipContent>
            </Tooltip>
          ) : null}
          <div className="flex items-center gap-0.5">
            {canRevert ? (
              <Tooltip delayDuration={200}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={EDIT_FROM_HERE}
                    className="text-muted-foreground hover:text-foreground"
                    onClick={() => handlers.onRevertTurn?.(row.turnId)}
                  >
                    <Undo2Icon className="size-3.5" aria-hidden />
                  </Button>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  sideOffset={4}
                  showArrow={false}
                  className={MESSAGE_META_TOOLTIP_CLASS}
                >
                  {EDIT_FROM_HERE}
                </TooltipContent>
              </Tooltip>
            ) : null}
            {copyText || hasPictures ? <UserMessageCopyButton parts={row.parts} /> : null}
          </div>
        </div>
        <MessageActionsMenu
          atMs={row.atMs}
          onCopy={copyText || hasPictures ? () => writeMessageToClipboard(row.parts) : undefined}
          onEdit={canRevert ? () => handlers.onRevertTurn?.(row.turnId) : undefined}
          className="hidden pointer-coarse:inline-flex"
        />
      </div>
    </div>
  );
}

function UserMessageCopyButton({ parts }: { parts: UserInputPart[] }) {
  const [copied, setCopied] = useState(false);
  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={COPY_TO_CLIPBOARD}
          familiar
          className="text-muted-foreground hover:text-foreground"
          onClick={async () => {
            try {
              await writeMessageToClipboard(parts);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1200);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? <CheckIcon className="size-3.5 text-primary" aria-hidden /> : <CopyIcon className="size-3.5" aria-hidden />}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} showArrow={false} className={MESSAGE_META_TOOLTIP_CLASS}>
        {COPY_TO_CLIPBOARD}
      </TooltipContent>
    </Tooltip>
  );
}

function AssistantRow({
  row,
  inExpandedWork = false,
}: {
  row: Extract<TimelineRow, { kind: "assistant" }>;
  inExpandedWork?: boolean;
}) {
  // The answer's footer (copy, the time) shows while the answer is pointed at.
  const pointer = useTurnPointer(row.turnId, !inExpandedWork);
  if (!row.text.trim()) return null;
  const text = inExpandedWork ? collapseRepeatedNarration(row.text) : row.text;
  return (
    <div
      data-timeline-kind="assistant"
      className={cn("group/assistant min-w-0 overflow-x-clip px-1", inExpandedWork ? "py-0.5" : "py-1")}
      {...pointer}
    >
      <ChatMarkdown
        text={text}
        streaming={row.streaming}
        className={inExpandedWork ? "text-muted-foreground" : undefined}
      />
    </div>
  );
}

/** Progress messages can be repeated verbatim by a provider. Clean that up
 *  only in the expanded activity history; the final reply and stored text stay
 *  exactly as the agent produced them. */
function collapseRepeatedNarration(text: string): string {
  let cleaned = text.replace(/([^\n*]{12,}?)\*{3,}\1/g, "$1");
  const largestOverlap = Math.min(Math.floor(cleaned.length / 2), 2_048);
  for (let length = largestOverlap; length >= 80; length -= 1) {
    if (cleaned.slice(0, length) === cleaned.slice(-length)) {
      cleaned = cleaned.slice(0, -length).trimEnd();
      break;
    }
  }
  return cleaned;
}

function ThinkingRow({ row }: { row: Extract<TimelineRow, { kind: "thinking" }> }) {
  return (
    <div data-timeline-kind="thinking" data-thinking-live="true" className="min-h-7 px-1">
      <ThinkingIndicator live label={row.label || THINKING} />
    </div>
  );
}

function WorkingRow({ row }: { row: Extract<TimelineRow, { kind: "working" }> }) {
  const clock = formatElapsedClock(row.startedAtMs);
  const lead = row.followUp ? DOUBLE_CHECKING : WORKING;
  return (
    <div data-timeline-kind="working" className="px-1 pb-1.5 pt-1">
      <div className="flex h-6 min-w-0 items-baseline text-sm leading-relaxed text-muted-foreground tabular-nums">
        <span className="relative shrink-0 overflow-hidden whitespace-nowrap">
          {lead}
          {clock ? (
            <>
              {" for "}
              <WorkingTimer startedAtMs={row.startedAtMs} />
            </>
          ) : null}
        </span>
      </div>
    </div>
  );
}

/** Simple mode's single line for a turn at work: what is happening, in plain words. */
function ProgressRow({ row }: { row: Extract<TimelineRow, { kind: "progress" }> }) {
  const clock = formatElapsedClock(row.startedAtMs);
  return (
    <div
      data-timeline-kind="progress"
      role="status"
      aria-live="polite"
      className="flex min-h-7 min-w-0 items-center gap-2 px-1 pb-2 pt-1"
    >
      <div className="min-w-0 flex-1">
        <LiveActivityRow
          label={`${row.label}…`}
          icon={<LoaderCircleIcon className="size-3.5 visible-animate-spin" aria-hidden />}
          active
        />
      </div>
      {clock ? (
        <span className="shrink-0 text-xs text-muted-foreground/70 tabular-nums" aria-hidden>
          <WorkingTimer startedAtMs={row.startedAtMs} />
        </span>
      ) : null}
    </div>
  );
}

function ToolStatusGlyph({ tool }: { tool: ToolRow }) {
  // The same 1rem slot as the live header's icon, so the icons of a list and of its header share one column.
  let glyph: ReactNode;
  if (tool.status === "running") {
    glyph = <LoaderCircleIcon className="size-3.5 visible-animate-spin" aria-hidden />;
  } else if (tool.status === "failed") {
    glyph = <XIcon className="size-3.5 text-destructive/70" aria-hidden />;
  } else {
    glyph = <WorkToolGlyph tool={tool} className="text-primary/75" />;
  }
  return <span className="flex size-4 shrink-0 items-center justify-center">{glyph}</span>;
}

function LiveToolIcon({ tool }: { tool: ToolRow }) {
  return <WorkToolGlyph tool={tool} />;
}

function toolInteractionProps(tool: ToolRow, handlers: TimelineRowHandlers) {
  if (tool.ids.length === 0) return {};
  return {
    onMouseEnter: () => handlers.onHoverIds?.(tool.ids),
    onMouseLeave: () => handlers.onHoverIds?.(null),
    onClick: () => handlers.onClickIds?.(tool.ids),
  };
}

const ToolLine = memo(function ToolLine({
  tool,
  turnId,
  handlers,
}: {
  tool: ToolRow;
  /** Item ids can repeat across turns; disclosure state must not. */
  turnId: string;
  handlers: TimelineRowHandlers;
}) {
  const { openDetailIds, onToggleDetail } = useTimelineDisclosure();
  const openPreview = useImagePreview();
  const w = useWords();
  // Pictures live in the step's result; nothing of them is drawn until opened.
  const shots = screenshotsFromResult(tool.result);
  const detail = stepDetail(tool);
  const opens = shots.length > 0 || detail.length > 0 || tool.label.length > LONG_LABEL_CHARS;
  if (!opens) {
    const interactive = tool.ids.length > 0;
    const className = cn(
      "flex min-h-6 w-full min-w-0 items-center gap-1.5 rounded-md px-1 text-left text-sm text-muted-foreground transition-colors duration-(--duration-quick) ease-out",
      interactive && "hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:text-foreground",
    );
    if (!interactive) {
      return (
        <div data-tool-line="" data-tool-status={tool.status} className={className}>
          <ToolStatusGlyph tool={tool} />
          <span className="min-w-0 flex-1 truncate">{tool.label}</span>
        </div>
      );
    }
    return (
      <Button
        variant="plain"
        type="button"
        data-tool-line=""
        data-tool-status={tool.status}
        className={className}
        {...toolInteractionProps(tool, handlers)}
      >
        <ToolStatusGlyph tool={tool} />
        <span className="min-w-0 flex-1 truncate">{tool.label}</span>
      </Button>
    );
  }
  const detailId = `step:${turnId}:${tool.id}`;
  const open = openDetailIds.has(detailId);
  const previewImages = shots.map((shot) => ({ src: shot.image, name: shot.name }));
  const highlightsPlan = tool.ids.length > 0;
  return (
    <div
      data-tool-line=""
      data-tool-status={tool.status}
      data-tool-shots={shots.length > 0 ? shots.length : undefined}
      data-open={open ? "true" : "false"}
    >
      <Button variant="plain"
        type="button"
        aria-expanded={open}
        aria-label={
          shots.length === 0
            ? undefined
            : open
              ? w.t("chat:timeline.hidePicture", { step: tool.label })
              : highlightsPlan
                ? w.t("chat:timeline.showPictureOnPlan", { step: tool.label })
                : w.t("chat:timeline.showPicture", { step: tool.label })
        }
        className={cn(
          "group/step flex min-h-6 w-full min-w-0 gap-1.5 rounded-md px-1 text-left text-sm text-muted-foreground transition-colors duration-(--duration-quick) ease-out hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:text-foreground",
          open ? "items-start py-0.5 text-foreground" : "items-center",
        )}
        onMouseEnter={highlightsPlan ? () => handlers.onHoverIds?.(tool.ids) : undefined}
        onMouseLeave={highlightsPlan ? () => handlers.onHoverIds?.(null) : undefined}
        onClick={() => {
          onToggleDetail(detailId);
          if (highlightsPlan && !open) handlers.onClickIds?.(tool.ids);
        }}
      >
        <span className={cn("flex shrink-0 items-center", open && "h-5")}>
          <ToolStatusGlyph tool={tool} />
        </span>
        {/* Opened, the whole label shows: T3 Code's opened row shows the full command. */}
        <span className={cn("min-w-0 flex-1", open ? "break-words whitespace-normal" : "truncate")}>{tool.label}</span>
        {shots.length > 0 ? (
          <span
            className={cn("flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground/70", open && "h-5")}
            aria-hidden
          >
            <CameraIcon className="size-3.5" />
            {shots.length > 1 ? shots.length : null}
          </span>
        ) : null}
        <span
          className={cn(
            "flex size-4 shrink-0 items-center justify-center text-muted-foreground/45 transition-colors duration-(--duration-quick) group-hover/step:text-muted-foreground",
            open && "h-5",
          )}
          aria-hidden
        >
          <ChevronRightIcon
            className={cn(
              "size-3 transition-transform duration-(--duration-fast) ease-[var(--ease-smooth-out)]",
              open && "rotate-90",
            )}
          />
        </span>
        {shots.length === 0 ? <span className="sr-only">{open ? HIDE_STEP : SHOW_STEP}</span> : null}
      </Button>
      {open && detail.length > 0 ? (
        <dl data-step-details="" className="ms-6 mt-0.5 mb-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs leading-5">
          {detail.map((line, index) => (
            <Fragment key={index}>
              <dt className="text-muted-foreground/65">{line.lead}</dt>
              <dd className="min-w-0 break-words text-muted-foreground">{line.text}</dd>
            </Fragment>
          ))}
        </dl>
      ) : null}
      {open && shots.length > 0 ? (
        <div data-step-details="" className="ms-7 mt-1 flex flex-wrap gap-2 pb-1">
          {shots.map((shot, index) =>
            openPreview ? (
              <Button variant="plain"
                key={`${shot.view}:${index}`}
                type="button"
                onClick={() => openPreview({ images: previewImages, index })}
                className="cursor-zoom-in overflow-hidden rounded-md ring-1 ring-border"
                aria-label={w.t("chat:composer.viewImage", { name: shot.name })}
              >
                {/* Chat pictures are data URLs; next/image does not apply. */}
                <img src={shot.image} alt={shot.name} loading="lazy" decoding="async" className="block h-20 w-32 object-cover" />
              </Button>
            ) : (
              <img
                key={`${shot.view}:${index}`}
                src={shot.image}
                alt={shot.name}
                loading="lazy"
                decoding="async"
                className="block h-20 w-32 rounded-md object-cover ring-1 ring-border"
              />
            ),
          )}
        </div>
      ) : null}
    </div>
  );
});

type ScrollFades = { top: boolean; bottom: boolean };

function fadeMask({ top, bottom }: ScrollFades): CSSProperties | undefined {
  if (!top && !bottom) return undefined;
  const mask = top && bottom
    ? "linear-gradient(to bottom, transparent, black 1.5rem, black calc(100% - 1.5rem), transparent)"
    : top
      ? "linear-gradient(to bottom, transparent, black 1.5rem)"
      : "linear-gradient(to bottom, black calc(100% - 1.5rem), transparent)";
  return { WebkitMaskImage: mask, maskImage: mask };
}

/** Eight steps (a step is 1.5rem, the box pads 0.25rem), so a box at rest never ends on half a step; the class below spells the same bound for Tailwind. */
const STEPS_BOX_HEIGHT = "min(12.25rem, 40dvh)";

/**
 * An opened group's steps sit in their own bounded, scrollable box
 * (T3 Code's expanded work group, faded edges), so opening two hundred steps
 * never pushes the conversation off the screen. A box scrolled to its newest
 * step keeps following new steps; one the person scrolled up in stays put.
 * Each opened step adds room for what it shows, and the box reopens where it
 * was left.
 */
function WorkStepsBox({
  groupId,
  turnId,
  tools,
  handlers,
  live,
}: {
  groupId: string;
  turnId: string;
  tools: ToolRow[];
  handlers: TimelineRowHandlers;
  live: boolean;
}) {
  const { stepScroll, openDetailIds } = useTimelineDisclosure();
  const ref = useRef<HTMLDivElement>(null);
  const [fades, setFades] = useState<ScrollFades>({ top: false, bottom: false });
  const [openedRoom, setOpenedRoom] = useState(0);
  const atEndRef = useRef(true);
  const previousTools = useRef(tools);

  const measure = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    const distanceFromEnd = element.scrollHeight - element.clientHeight - element.scrollTop;
    atEndRef.current = distanceFromEnd <= 1;
    const top = element.scrollTop > 1;
    const bottom = distanceFromEnd > 1;
    setFades((previous) => (previous.top === top && previous.bottom === bottom ? previous : { top, bottom }));
    let room = 0;
    for (const details of element.querySelectorAll<HTMLElement>("[data-step-details]")) room += details.offsetHeight;
    setOpenedRoom(room);
  }, []);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const saved = stepScroll.get(groupId);
    // A group still at work opens on its newest step.
    element.scrollTop = saved ?? (live ? element.scrollHeight : 0);
    measure();
    const content = element.firstElementChild;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (content) observer.observe(content);
    return () => observer.disconnect();
    // Restores once per mount; later scrolls are the person's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    const previous = previousTools.current;
    if (previous === tools) return;
    previousTools.current = tools;
    const element = ref.current;
    if (!element) return;
    if (shouldFollowWorkGroupAppend(previous, tools, atEndRef.current ? 0 : Infinity)) {
      element.scrollTop = element.scrollHeight;
      stepScroll.set(groupId, element.scrollTop);
    }
    measure();
  }, [groupId, measure, stepScroll, tools]);

  // A step opened or closed changes the room the box makes for it.
  useLayoutEffect(measure, [measure, openDetailIds]);

  return (
    <div
      ref={ref}
      role="region"
      aria-label={STEPS_REGION}
      tabIndex={0}
      data-work-steps=""
      onScroll={() => {
        const element = ref.current;
        if (element) stepScroll.set(groupId, element.scrollTop);
        measure();
      }}
      style={{
        ...fadeMask(fades),
        ...(openedRoom > 0 ? { maxHeight: `calc(${STEPS_BOX_HEIGHT} + ${openedRoom}px)` } : null),
      }}
      className="max-h-[min(12.25rem,40dvh)] overflow-x-hidden overflow-y-auto rounded-md [-ms-overflow-style:none] [scrollbar-width:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 [&::-webkit-scrollbar]:hidden"
    >
      <div className="flex min-w-0 flex-col py-0.5">
        {tools.map((tool) => (
          <ToolLine key={tool.id} tool={tool} turnId={turnId} handlers={handlers} />
        ))}
      </div>
    </div>
  );
}

function DisclosureChevron({ open }: { open: boolean }) {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground/55" aria-hidden>
      <ChevronRightIcon
        className={cn(
          "size-3 transition-transform duration-(--duration-fast) ease-[var(--ease-smooth-out)]",
          open && "rotate-90",
        )}
      />
    </span>
  );
}

function WorkGroupRow({
  row,
  handlers,
}: {
  row: Extract<TimelineRow, { kind: "work-group" }>;
  handlers: TimelineRowHandlers;
}) {
  const { expandedGroupIds, onToggleGroup } = useTimelineDisclosure();
  const toggled = expandedGroupIds.has(row.id);
  const expanded = toggled ? row.collapsed : !row.collapsed;
  const groupIcon = lucideForWorkGroup(row.tools);
  const failed = row.tools.some((tool) => tool.status === "failed");
  return (
    <div
      data-timeline-kind="work-group"
      data-open={expanded ? "true" : "false"}
      className={cn("px-0.5", expanded ? "pb-1" : "pb-0.5")}
    >
      <Button variant="plain"
        type="button"
        aria-expanded={expanded}
        onClick={() => onToggleGroup(row.id)}
        className="group/work-group flex min-h-7 w-full items-center gap-1.5 rounded-md px-0.5 py-0.5 text-left text-sm text-muted-foreground transition-colors duration-(--duration-quick) ease-out hover:text-foreground focus-visible:outline-none focus-visible:text-foreground"
      >
        <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground/65">
          <HearthWorkIcon icon={groupIcon} className="size-4" />
        </span>
        <span className="min-w-0 flex-1 truncate">{row.summary}</span>
        {failed ? <XIcon className="size-3 shrink-0 text-destructive/60" aria-hidden /> : null}
        {!expanded ? (
          <span className="shrink-0 text-xs text-muted-foreground/60 tabular-nums" aria-hidden>
            {row.tools.length}
          </span>
        ) : null}
        <DisclosureChevron open={expanded} />
        <span className="sr-only">{expanded ? HIDE_WORK : SHOW_WORK}</span>
      </Button>
      {expanded ? (
        <div className="ms-7 mt-0.5">
          <WorkStepsBox groupId={row.id} turnId={row.turnId} tools={row.tools} handlers={handlers} live={false} />
        </div>
      ) : null}
    </div>
  );
}

function ToolLiveRow({
  row,
  handlers,
}: {
  row: Extract<TimelineRow, { kind: "tool-live" }>;
  handlers: TimelineRowHandlers;
}) {
  const { expandedGroupIds, onToggleGroup } = useTimelineDisclosure();
  const expanded = expandedGroupIds.has(row.groupId);
  const failed = row.tool.status === "failed";
  if (!row.active) {
    return (
      <div data-timeline-kind="tool-live" data-tool-status={row.tool.status} className="px-1 pb-0.5">
        <ToolLine tool={row.tool} turnId={row.turnId} handlers={handlers} />
      </div>
    );
  }
  const hoverIds = row.tool.ids.length > 0 ? row.tool.ids : null;
  return (
    <div
      data-timeline-kind="tool-live"
      data-tool-status={row.tool.status}
      data-open={expanded ? "true" : "false"}
      className="px-1 pb-1"
    >
      <Button variant="plain"
        type="button"
        aria-expanded={expanded}
        className="group/live-work flex min-h-6 w-full max-w-full cursor-pointer items-center gap-1 rounded-md text-left transition-colors duration-(--duration-quick) ease-out hover:bg-muted/40 focus-visible:outline-none focus-visible:text-foreground"
        onMouseEnter={hoverIds ? () => handlers.onHoverIds?.(hoverIds) : undefined}
        onMouseLeave={hoverIds ? () => handlers.onHoverIds?.(null) : undefined}
        onClick={() => onToggleGroup(row.groupId)}
      >
        <div className="min-w-0 flex-1">
          <LiveActivityRow
            label={row.tool.label}
            icon={<LiveToolIcon tool={row.tool} />}
            active={row.active}
            failed={failed}
          />
        </div>
        {row.tools.length > 1 && !expanded ? (
          <span className="shrink-0 text-xs text-muted-foreground/60 tabular-nums" aria-hidden>
            {row.tools.length}
          </span>
        ) : null}
        <DisclosureChevron open={expanded} />
        <span className="sr-only">{expanded ? HIDE_WORK : SHOW_WORK}</span>
      </Button>
      {expanded ? (
        <div className="mt-0.5">
          <WorkStepsBox groupId={row.groupId} turnId={row.turnId} tools={row.tools} handlers={handlers} live />
        </div>
      ) : null}
    </div>
  );
}

function PlanRow({ row }: { row: Extract<TimelineRow, { kind: "plan" }> }) {
  return (
    <ul data-timeline-kind="plan" className="space-y-1 px-2 pb-2 pt-1 text-sm">
      {row.steps.map((step, index) => (
        <li key={`${index}:${step.step}`} className="flex items-start gap-2 text-muted-foreground">
          <PlanMark status={step.status} />
          <span className={cn(step.status === "completed" && "text-foreground/80")}>{step.step}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Hearth's own check of the house, said as one quiet line under the answer ("Plan check · 7 need a fix · 6 worth a
 * look") that opens into the details, so the answer stays the thing a person reads.
 */
function PlanCheckRow({ row }: { row: Extract<TimelineRow, { kind: "plan-check" }> }) {
  const { openDetailIds, onToggleDetail } = useTimelineDisclosure();
  const open = openDetailIds.has(row.id);
  const summary = planCheckSummary(row.text);
  return (
    <div data-timeline-kind="plan-check" data-open={open ? "true" : "false"} className="px-1 pb-1">
      <Button variant="plain"
        type="button"
        aria-expanded={open}
        onClick={() => onToggleDetail(row.id)}
        className="inline-flex min-h-6 max-w-full min-w-0 items-start gap-1 rounded-md py-1 pe-1 text-left text-xs leading-4 text-muted-foreground transition-colors duration-(--duration-quick) ease-out hover:text-foreground focus-visible:outline-none focus-visible:text-foreground"
      >
        <span className="min-w-0">{summary}</span>
        <DisclosureChevron open={open} />
      </Button>
      {open ? (
        // A long check stays in its own box instead of pushing the thread.
        <div className="hearth-overlay-scroll mb-1 max-h-48 overflow-y-auto text-xs leading-relaxed text-muted-foreground">
          {row.text.split(/\n{2,}/).map((paragraph, index) => (
            <p key={index} className={cn(index > 0 && "mt-1.5")}>{paragraph}</p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function PanelRow({ row }: { row: Extract<TimelineRow, { kind: "panel" }> }) {
  const panel = useExploreStore((s) => s.panels.find((item) => item.id === row.panelId));
  return panel ? <PanelCard panel={panel} inChat /> : null;
}

function PlanMark({ status }: { status: "pending" | "inProgress" | "completed" }) {
  if (status === "completed") return <CheckIcon className="mt-0.5 size-3.5 text-primary" aria-hidden />;
  if (status === "inProgress") {
    return <LoaderCircleIcon className="mt-0.5 size-3.5 visible-animate-spin" aria-hidden />;
  }
  return <span className="mt-1.5 size-2 shrink-0 rounded-full border border-border" aria-hidden />;
}

function RowTimestamp({ atMs, className }: { atMs: number; className?: string }) {
  if (!isWallClockMs(atMs)) return null;
  const label = formatDayAwareClock(atMs);
  if (!label) return null;
  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <span className={cn("px-1 text-xs text-muted-foreground/80 tabular-nums", className)}>{label}</span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} showArrow={false} className={MESSAGE_META_TOOLTIP_CLASS}>
        {formatClockTooltip(atMs)}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The final answer's quiet line. What the turn did to the plan is said on the "Worked for…" header when there is one
 * (`mergeTurnMeta`); here it stays only for a turn that did no visible work. Copy is always there, small; the time shows
 * while the answer or this line is pointed at or has the keyboard. On a touchscreen both, with Edit where it applies,
 * are in the one "Message actions" menu.
 */
function TurnFooterRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "turn-footer" }>;
}) {
  const [copied, setCopied] = useState(false);
  const pointed = useTurnHovered(row.turnId);
  const pointer = useTurnPointer(row.turnId);
  const copyAll = () => navigator.clipboard.writeText(row.copyText);
  return (
    <div
      data-timeline-kind="turn-footer"
      data-pointed={pointed ? "true" : undefined}
      {...pointer}
      className="flex min-h-6 items-center gap-1 px-1 pb-2 text-xs text-muted-foreground tabular-nums"
    >
      {row.announceChanges ? <span className="pe-1">{changesOnThePlan(row.changeCount)}</span> : null}
      <span className="flex items-center gap-1 pointer-coarse:hidden">
        {row.copyText ? (
          <Tooltip delayDuration={200}>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={COPY_TO_CLIPBOARD}
                familiar
                className="-ms-1.5 text-muted-foreground hover:text-foreground"
                onClick={async () => {
                  try {
                    await copyAll();
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1200);
                  } catch {
                    setCopied(false);
                  }
                }}
              >
                {copied ? <CheckIcon className="size-3.5 text-primary" aria-hidden /> : <CopyIcon className="size-3.5" aria-hidden />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4} showArrow={false} className={MESSAGE_META_TOOLTIP_CLASS}>
              {copied ? "Copied" : COPY_TO_CLIPBOARD}
            </TooltipContent>
          </Tooltip>
        ) : null}
        <span data-turn-meta="" className="transition-opacity duration-(--duration-quick) ease-out">
          <RowTimestamp atMs={row.atMs} />
        </span>
      </span>
      {row.copyText || isWallClockMs(row.atMs) ? (
        <MessageActionsMenu atMs={row.atMs} onCopy={row.copyText ? copyAll : undefined} className="ms-auto hidden pointer-coarse:inline-flex" />
      ) : null}
    </div>
  );
}

/**
 * One menu for what can be done with a message, where there is no hover to show it: when it was said, Copy, and
 * (on a request) Edit from here. Shown on touch only; a pointer has the small buttons.
 */
function MessageActionsMenu({
  atMs,
  onCopy,
  onEdit,
  className,
}: {
  atMs: number;
  onCopy?: () => void | Promise<void>;
  onEdit?: () => void;
  className?: string;
}) {
  const stamp = isWallClockMs(atMs) ? formatDayAwareClock(atMs) : "";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={MESSAGE_ACTIONS}
          className={cn("text-muted-foreground hover:text-foreground", className)}
        >
          <MoreHorizontalIcon className="size-3.5" aria-hidden />
          <span className="sr-only">{MESSAGE_ACTIONS}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        {stamp ? <DropdownMenuLabel className="font-normal text-muted-foreground tabular-nums">{stamp}</DropdownMenuLabel> : null}
        {onCopy ? (
          <DropdownMenuItem onSelect={() => void onCopy()}>
            <CopyIcon aria-hidden /> {COPY_TO_CLIPBOARD}
          </DropdownMenuItem>
        ) : null}
        {onEdit ? (
          <DropdownMenuItem onSelect={onEdit}>
            <Undo2Icon aria-hidden /> {EDIT_FROM_HERE}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The one line above a finished answer: how long the AI worked and what it did to the plan. Opening it lists the
 * steps as rows right below. It is the only place the turn's work is named; the time and copy live on the footer.
 */
function WorkedSummaryRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "worked-summary" }>;
}) {
  const { expandedFoldIds, onToggleFold } = useTimelineDisclosure();
  const w = useWords();
  const expanded = expandedFoldIds.has(row.id);
  const spoken = formatWorkedDuration(row.durationMs);
  const label = spoken ? workedFor(spoken) : SHOW_WORK;
  const changes = row.changes === undefined ? "" : changesOnThePlan(row.changes);
  const summary = changes ? `${label} · ${changes}` : label;
  return (
    <div data-timeline-kind="worked-summary" data-open={expanded ? "true" : "false"} className="px-1 pt-1 pb-1.5">
      <Button variant="plain"
        type="button"
        aria-expanded={expanded}
        aria-label={expanded ? w.t("chat:timeline.hideSteps", { summary }) : w.t("chat:timeline.showSteps", { summary })}
        onClick={() => onToggleFold(row.id)}
        // Starts at the answer's own left edge, and a long change count wraps under the duration instead of being clipped.
        className="inline-flex min-h-6 max-w-full min-w-0 items-start gap-1 rounded-md py-1 pe-1 text-left text-xs leading-4 text-muted-foreground tabular-nums transition-colors duration-(--duration-quick) ease-out hover:text-foreground focus-visible:outline-none focus-visible:text-foreground"
      >
        <span className="flex min-w-0 flex-wrap gap-x-1">
          <span className="whitespace-nowrap">{label}</span>
          {changes ? <span className="text-muted-foreground/70">· {changes}</span> : null}
        </span>
        <DisclosureChevron open={expanded} />
      </Button>
    </div>
  );
}

function BringBackRow({
  row,
  handlers,
}: {
  row: Extract<TimelineRow, { kind: "bring-back" }>;
  handlers: TimelineRowHandlers;
}) {
  const reduced = usePrefersReducedMotion();
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (reduced) return;
    const timer = window.setTimeout(() => setElapsed(true), 320);
    return () => window.clearTimeout(timer);
  }, [reduced]);
  const gone = reduced || elapsed;
  const innerHandlers: TimelineRowHandlers = { ...handlers, onRevertTurn: undefined, latestTurnId: undefined };
  return (
    <div data-timeline-kind="bring-back" className="overflow-x-clip px-1 pb-4 pt-1">
      {gone ? null : (
        <div className="hearth-turn-slide-out overflow-hidden">
          {row.foldedRows.map((inner) => (
            <TimelineRowView key={inner.id} row={inner} handlers={innerHandlers} />
          ))}
        </div>
      )}
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => handlers.onRevertTurn?.(row.turnId)}
      >
        <Redo2Icon className="size-3" aria-hidden />
        {BRING_IT_BACK}
      </Button>
    </div>
  );
}

export function TimelineListFooter(): ReactNode {
  return (
    <div aria-hidden>
      <div style={{ height: "var(--composer-height, 0px)" }} />
      <div className="h-3 sm:h-4" />
    </div>
  );
}
