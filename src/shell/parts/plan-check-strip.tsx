"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useEditorStore } from "@/editor/store";
import { useSettledModel } from "@/editor/painted-model";
import { withoutDismissed } from "@/core/validation";
import { constructionReadiness, readinessGapPrompt, readinessGaps, type Readiness, type ReadinessReason } from "@/core/readiness";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { beginShellResize, endShellResize } from "@/editor/shell/resize-session";
import { settingsRowOffered, StudioSettings, type StudioSettingsRow } from "@/editor/settings/StudioSettings";
import { useActions } from "@/shell/LayoutProvider";
import { askAboutFindings } from "@/editor/panels/ask-findings";
import { resizeIssuesPanel } from "@/editor/panels/issues-resize";
import type { Code } from "@hearth/words";
import { useWords, type Words } from "@/words/use-words";
import { LoaderCircle } from "lucide-react";
import { useWorkingChecks, type WorkingCheck } from "@/agent/client/working-check";

/**
 * What the two plan-check parts share: the strip under the house, its headline that opens and closes it, Ask and the readiness gaps, each with its own way to settle it. The Findings summary
 * (Simple) and the Plan check (Architect) fill it.
 */

export type Tone = "problem" | "context" | "review" | "clear";

/** The house as the check last read it: findings the person has not set aside, and the readiness built from them (the same answer as the export dialog). */
export function useCheckedHouse() {
  const model = useSettledModel();
  const issues = useEditorStore((s) => s.issues);
  const dismissed = useEditorStore((s) => s.dismissedIssueKeys);
  const checking = useEditorStore((s) => s.derivedPending);
  const checkError = useEditorStore((s) => s.derivedError);
  const live = useMemo(() => withoutDismissed(issues, new Set(dismissed)), [issues, dismissed]);
  const readiness = useMemo(() => constructionReadiness(model, live), [model, live]);
  const gaps = useMemo(() => readinessGaps(readiness), [readiness]);
  return { model, issues, live, readiness, gaps, checking, checkError };
}

export type CheckedHouse = ReturnType<typeof useCheckedHouse>;

/**
 * The AI's latest check of its working copy while a request on this house is running, or null. It is work in progress and is never read as the house's state: it is there only while the request is open
 * (a request that ends, is stopped or fails takes it away at once, whatever its events did or did not say), and only for the house that is open.
 */
export function useWorkingCheck(): WorkingCheck | null {
  const houseId = useEditorStore((s) => s.model.id);
  const turns = useEditorStore((s) => s.agentTurns);
  const byTurn = useWorkingChecks((s) => s.byTurn);
  return useMemo(() => {
    let latest: WorkingCheck | null = null;
    for (const check of Object.values(byTurn)) {
      const turn = turns[check.turnId];
      if (!turn?.open || turn.modelId !== houseId) continue;
      if (!latest || check.order > latest.order) latest = check;
    }
    return latest;
  }, [byTurn, turns, houseId]);
}

/** "Working: 10 need a fix · 5 worth a look", the AI's counts said as the activity list says them. It sits beside the house's own check and never replaces it. */
function workingWords(check: WorkingCheck, w: Words): string {
  const parts: string[] = [];
  if (check.errors) parts.push(w.t("shell:planCheck.counts.error", { count: check.errors }));
  if (check.warnings) parts.push(w.t("shell:planCheck.counts.warning", { count: check.warnings }));
  if (check.info) parts.push(w.t("shell:planCheck.counts.info", { count: check.info }));
  if (parts.length === 0) parts.push(w.t("shell:planCheck.counts.none"));
  return w.t("shell:planCheck.working", { counts: parts.join(" · ") });
}

/** Things the drawn house itself gets wrong, as opposed to facts still to confirm about the place or the paperwork. */
export function designProblems(readiness: Readiness): ReadinessReason[] {
  return readiness.reasons.filter((r) => r.kind === "problem");
}

const TONE_TEXT = {
  problem: "text-destructive",
  context: "text-amber-700 dark:text-amber-400",
  review: "text-foreground/80",
  clear: "text-foreground/80",
} as const;

const TONE_DOT = {
  problem: "bg-destructive",
  context: "bg-amber-500",
  review: "bg-amber-500/60",
  clear: "bg-muted-foreground/50",
} as const;

/** Where in the house settings the person can settle each gap by hand. */
const GAP_SETTINGS: Record<string, { row: StudioSettingsRow; words: Code }> = {
  location: { row: "location", words: "shell:planCheck.settle.location" },
  lot: { row: "lot", words: "shell:planCheck.settle.lot" },
  soil: { row: "ground", words: "shell:planCheck.settle.ground" },
  services: { row: "services", words: "shell:planCheck.settle.services" },
  engineering: { row: "engineer", words: "shell:planCheck.settle.engineering" },
  approval: { row: "approval", words: "shell:planCheck.settle.approval" },
};

/** Only the person can record these, so the design partner is asked about them, not to fix them. */
const RECORDED_BY_PERSON = new Set(["engineering", "approval"]);

function gapTag(gap: ReadinessReason, w: Words): string {
  if (gap.kind === "problem") return w.t("shell:planCheck.tag.fix");
  if (gap.kind === "review") return w.t("shell:planCheck.tag.look");
  if (gap.code === "engineering") return w.t("shell:planCheck.tag.notChecked");
  return gap.code === "approval" ? w.t("shell:planCheck.tag.notApproved") : w.t("shell:planCheck.tag.notSet");
}

/** The readiness gaps, each with its tag, its detail, a way to settle it in the settings, and Ask. */
export function GapRows({ gaps, onSettle }: { gaps: readonly ReadinessReason[]; onSettle: (row: StudioSettingsRow) => void }) {
  const w = useWords();
  const actions = useActions();
  return gaps.map((gap) => {
    // Where the layout's settings leave a row out, the gap is settled by asking.
    const settle = GAP_SETTINGS[gap.code] && settingsRowOffered(GAP_SETTINGS[gap.code]!.row, actions) ? GAP_SETTINGS[gap.code] : undefined;
    // Ask uses the words on the row. Where the settings row is absent, water and waste are said in plain words.
    const detail = gap.code === "services" && !settle ? w.t("shell:planCheck.settle.servicesPlain") : gap.detail;
    return (
      <li key={gap.code} className="bg-muted/30" data-hearth-readiness-gap={gap.code}>
        <div className="flex items-start gap-1 pr-3">
          <span className="mt-3.5 ml-3 size-3.5 shrink-0" />
          <div className="flex min-w-0 flex-1 items-start gap-3 py-2.5 pr-2 text-sm">
            <span
              className={cn(
                "mt-1.5 size-1.5 shrink-0 rounded-full",
                gap.kind === "problem" ? "bg-destructive" : "bg-muted-foreground",
              )}
              aria-hidden
            />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-foreground/90">{gap.title}</span>
                <span className="text-micro text-muted-foreground/80">{gapTag(gap, w)}</span>
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                {detail}
              </span>
            </span>
          </div>
          <div className="mt-2 flex shrink-0 flex-col items-end gap-1">
            {settle ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => onSettle(settle.row)}
              >
                {w.t(settle.words)}
              </Button>
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => askAboutFindings(readinessGapPrompt({ ...gap, detail }))}
            >
              {RECORDED_BY_PERSON.has(gap.code) ? w.t("shell:planCheck.askAbout") : w.t("shell:planCheck.askToFix")}
            </Button>
          </div>
        </div>
      </li>
    );
  });
}

/** The handle on the strip's top edge: drag to open it and size it, double-click to open or close it. */
export function ResizeEdge() {
  const expanded = useEditorStore((s) => s.issuesExpanded);
  const setIssuesExpanded = useEditorStore((s) => s.setIssuesExpanded);
  const height = useEditorStore((s) => s.issuesHeight);
  const w = useWords();
  const dragRef = useRef<{ startY: number; startH: number; expanded: boolean } | null>(null);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      event.preventDefault();
      const next = resizeIssuesPanel({
        expanded: drag.expanded,
        startHeight: drag.startH,
        startY: drag.startY,
        clientY: event.clientY,
      });
      const store = useEditorStore.getState();
      if (next.expanded !== store.issuesExpanded) store.setIssuesExpanded(next.expanded);
      if (next.height !== store.issuesHeight) store.setIssuesHeight(next.height);
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      endShellResize();
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={w.t("shell:planCheck.resize")}
      aria-valuenow={expanded ? height : 0}
      data-hearth-issues-resize
      className="absolute inset-x-0 -top-1 z-10 h-2 cursor-ns-resize touch-none transition-colors duration-(--duration-quick) ease-out hover:bg-accent/25"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        beginShellResize();
        document.body.style.cursor = "ns-resize";
        document.body.style.userSelect = "none";
        dragRef.current = { startY: e.clientY, startH: height, expanded };
      }}
      onDoubleClick={(e) => {
        e.preventDefault();
        setIssuesExpanded(!expanded);
      }}
    />
  );
}

/**
 * The strip: one line closed, with the headline giving way before the label or See details do; open, its tools, Ask and Hide details, and the list. `children` is the list's rows, given the
 * way to open the settings on a row.
 */
export function CheckStrip({
  checked,
  compact,
  edge,
  title,
  aside,
  tools,
  headline,
  tone,
  canAsk,
  onAsk,
  empty,
  emptyText,
  working,
  children,
}: {
  /** The house as the part read it (`useCheckedHouse`). */
  checked: CheckedHouse;
  /** Marks the strip as the one-line summary (`data-hearth-issues-compact`). */
  compact?: boolean;
  edge?: ReactNode;
  /** Before the headline, in small capitals. */
  title?: string;
  /** After the headline, the findings counted. */
  aside?: ReactNode;
  /** In the open strip, before Ask. */
  tools?: ReactNode;
  headline: string;
  tone: Tone;
  canAsk: boolean;
  onAsk: () => void;
  /** The list has no rows. */
  empty: boolean;
  /** What to say when the list is empty for a reason of its own, such as a building approval still to come. */
  emptyText?: string;
  /** While the AI works: its latest check, said apart and quietly beside the headline, which stays the house's own. */
  working?: WorkingCheck | null;
  children: (onSettle: (row: StudioSettingsRow) => void) => ReactNode;
}) {
  const { live, gaps, checking, checkError } = checked;
  const expanded = useEditorStore((s) => s.issuesExpanded);
  const setIssuesExpanded = useEditorStore((s) => s.setIssuesExpanded);
  const height = useEditorStore((s) => s.issuesHeight);
  const [settingsRow, setSettingsRow] = useState<StudioSettingsRow | null>(null);
  const w = useWords();

  return (
    <div
      className="relative shrink-0 border-t border-border/80 bg-card"
      data-hearth-issues
      data-hearth-issues-compact={compact ? "true" : undefined}
      data-hearth-issues-expanded={expanded ? "true" : "false"}
    >
      {edge}
      <div
        className={cn(
          "flex min-h-8 w-full items-center gap-x-3 gap-y-1 px-3 py-1 text-xs sm:px-4",
          expanded ? "flex-wrap" : "flex-nowrap",
        )}
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setIssuesExpanded(!expanded)}
          aria-expanded={expanded}
          className="h-auto min-w-0 shrink justify-start px-1.5 py-1 text-left text-xs font-normal"
        >
          {/* The words sit on one baseline; the group is centred in the button, which is taller on a touchscreen. */}
          <span className="flex min-w-0 items-baseline gap-2 sm:gap-3">
            {title ? <span className="shrink-0 tracking-[0.16em] whitespace-nowrap text-muted-foreground uppercase">{title}</span> : null}
            {!checkError && !checking ? (
              <span className={cn("size-1.5 shrink-0 self-center rounded-full", TONE_DOT[tone])} data-hearth-plan-check-tone={tone} aria-hidden />
            ) : null}
            <span className={cn("min-w-0 truncate font-medium", checkError || checking ? "text-foreground/80" : TONE_TEXT[tone])}>
              {checkError ?? (checking ? w.t("shell:planCheck.checking") : headline)}
            </span>
            {aside}
          </span>
        </Button>
        {working ? (
          <span
            className="flex min-w-0 shrink items-center gap-1.5 text-xs text-muted-foreground"
            role="status"
            data-hearth-plan-check-working="true"
          >
            <LoaderCircle className="size-3 shrink-0 animate-spin" aria-hidden />
            <span className="truncate">{workingWords(working, w)}</span>
          </span>
        ) : null}
        {expanded ? (
          <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1">
            {tools}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={!canAsk}
              onClick={onAsk}
            >
              {w.t("shell:planCheck.askToFix")}
            </Button>
            <Button
              type="button"
              variant="quiet"
              size="xs"
              onClick={() => setIssuesExpanded(false)}
              aria-expanded={true}
            >
              {w.t("shell:planCheck.hideDetails")}
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="quiet"
            size="xs"
            className="ml-auto shrink-0 whitespace-nowrap"
            onClick={() => setIssuesExpanded(true)}
            aria-expanded={false}
          >
            {w.t("shell:planCheck.seeDetails")}
          </Button>
        )}
      </div>
      {expanded ? (
        <ScrollArea style={{ height }} className="border-t border-border/60">
          {empty ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              {checkError ?? (checking ? w.t("shell:planCheck.checking") : emptyText ?? (live.length === 0 && gaps.length === 0 ? w.t("shell:planCheck.clear") : w.t("shell:planCheck.nothingHere")))}
            </p>
          ) : (
            <ul className="divide-y divide-border/40">{children(setSettingsRow)}</ul>
          )}
        </ScrollArea>
      ) : null}
      {settingsRow ? (
        <StudioSettings
          key={settingsRow}
          open
          onOpenChange={(open) => {
            if (!open) setSettingsRow(null);
          }}
          focusRow={settingsRow}
        />
      ) : null}
    </div>
  );
}
