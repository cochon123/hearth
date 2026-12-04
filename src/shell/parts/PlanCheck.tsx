"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { useEditorStore } from "@/editor/store";
import {
  askAboutFindingsPrompt,
  askAboutGroupPrompt,
  collapsedHeadline,
  findingsSummary,
  groupIssues,
  headlineTone,
  severityLabel,
  visibleIssues,
  type Issue,
  type IssueGroup,
  type IssueSeverity,
} from "@/core/validation";
import { readinessPrompt, readinessStage } from "@/core/readiness";
import { Button } from "@/components/ui/button";
import { getSystem } from "@/systems/registry";
import { systemAccent, systemAccentFill } from "@/systems/accents";
import { askAboutFindings } from "@/editor/panels/ask-findings";
import type { Code } from "@hearth/words";
import { useWords, type Words } from "@/words/use-words";
import { CheckStrip, GapRows, ResizeEdge, useCheckedHouse, useWorkingCheck } from "./plan-check-strip";

const FILTERS: { id: "all" | IssueSeverity; words: Code }[] = [
  { id: "all", words: "shell:planCheck.filter.all" },
  { id: "error", words: "shell:planCheck.filter.error" },
  { id: "warning", words: "shell:planCheck.filter.warning" },
  { id: "info", words: "shell:planCheck.filter.info" },
];

function bulkSeverity(filter: "all" | IssueSeverity): IssueSeverity {
  if (filter === "all") return "error";
  return filter;
}

function bulkCopy(severity: IssueSeverity, count: number, w: Words): string {
  if (severity === "error") return w.t("shell:planCheck.bulk.error", { count });
  if (severity === "warning") return w.t("shell:planCheck.bulk.warning", { count });
  return w.t("shell:planCheck.bulk.info", { count });
}

function rowTint(severity: IssueSeverity): string {
  if (severity === "error") return "bg-destructive/10";
  if (severity === "warning") return "bg-amber-500/10";
  return "bg-sky-500/5";
}

function severityDot(severity: IssueSeverity): string {
  if (severity === "error") return "bg-destructive";
  if (severity === "warning") return "bg-amber-500";
  return "bg-sky-500";
}

/** The Plan check (Architect): every finding by discipline, with filters, fixes one by one or in bulk, and setting a note aside; and, under "All", the readiness gaps too. */
export function PlanCheck() {
  const checked = useCheckedHouse();
  const working = useWorkingCheck();
  const { model, issues, live, readiness, gaps, checking, checkError } = checked;
  const focusedIssueId = useEditorStore((s) => s.focusedIssueId);
  const focusFinding = useEditorStore((s) => s.focusFinding);
  const dismissFinding = useEditorStore((s) => s.dismissFinding);
  const dispatch = useEditorStore((s) => s.dispatch);
  const dispatchBatch = useEditorStore((s) => s.dispatchBatch);
  const filter = useEditorStore((s) => s.issuesFilter);
  const setIssuesFilter = useEditorStore((s) => s.setIssuesFilter);
  const w = useWords();
  const shown = useMemo(() => visibleIssues(live, filter), [live, filter]);
  const groups = useMemo(() => groupIssues(shown), [shown]);
  const stage = readinessStage(readiness);
  const shownGaps = filter === "all" ? gaps : [];
  const scope = bulkSeverity(filter);
  const fixable = shown.filter((i) => i.fix && (filter === "all" ? i.severity === "error" : i.severity === scope));
  const [failedFixIds, setFailedFixIds] = useState<Set<string>>(() => new Set());
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());
  const pendingFixIds = useRef(new Set<string>());
  const pendingFixHouse = useRef<string | null>(null);

  const noteFailed = useCallback((ids: string[], remaining: Issue[]) => {
    const leftover = new Set(remaining.map((i) => i.id));
    setFailedFixIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (leftover.has(id)) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (pendingFixHouse.current !== model.id) {
      pendingFixIds.current.clear();
      return;
    }
    if (checking || checkError || pendingFixIds.current.size === 0) return;
    const ids = [...pendingFixIds.current];
    pendingFixIds.current.clear();
    noteFailed(ids, issues);
  }, [model.id, checking, checkError, issues, noteFailed]);

  const waitForFixes = (ids: string[]) => {
    pendingFixHouse.current = model.id;
    for (const id of ids) pendingFixIds.current.add(id);
  };

  const applyFix = (issue: Issue) => {
    if (!issue.fix) return;
    waitForFixes([issue.id]);
    dispatch(issue.fix, w.t("shell:planCheck.fixOne"));
  };

  const applyGroup = (group: IssueGroup) => {
    const commands = group.fixable.map((issue) => issue.fix!).filter(Boolean);
    if (commands.length === 0) return;
    const ids = group.fixable.map((issue) => issue.id);
    waitForFixes(ids);
    if (commands.length === 1) {
      dispatch(commands[0]!, group.fixLabel ?? w.t("shell:planCheck.fixOne"));
    } else {
      dispatchBatch(commands, group.fixLabel ?? w.t("shell:planCheck.fixMany", { count: commands.length }));
    }
  };

  const applyAll = () => {
    const commands = fixable.map((i) => i.fix!).filter(Boolean);
    if (commands.length === 0) return;
    const ids = fixable.map((i) => i.id);
    waitForFixes(ids);
    dispatchBatch(commands, w.t("shell:planCheck.fixMany", { count: commands.length }));
  };

  const focusGroup = (group: IssueGroup) => {
    focusFinding({
      elementIds: group.elementIds,
      levelId: group.levelId,
      systemId: group.systemId,
      issueId: group.issues[0]?.id,
    });
  };

  const toggleGroup = (key: string) => {
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const headline = stage === "approval" && live.length === 0 ? w.t("shell:planCheck.approvalToCome") : collapsedHeadline(live, gaps);

  return (
    <CheckStrip
      checked={checked}
      edge={<ResizeEdge />}
      title={w.t("shell:planCheck.title")}
      working={working}
      aside={
        live.length > 0 && gaps.length === 0 && headline !== findingsSummary(live) ? (
          <span className="hidden font-mono text-muted-foreground/70 sm:inline">{findingsSummary(live)}</span>
        ) : null
      }
      tools={
        <>
          {FILTERS.map((f) => (
            <Button
              key={f.id}
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setIssuesFilter(f.id)}
              aria-pressed={filter === f.id}
              className={cn("rounded-full text-micro tracking-wide", filter === f.id ? "bg-foreground/10 font-medium text-foreground" : "text-muted-foreground")}
            >
              {w.t(f.words)}
            </Button>
          ))}
          {fixable.length > 0 ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="ml-1"
              disabled={checking || Boolean(checkError)}
              onClick={applyAll}
            >
              {bulkCopy(scope, fixable.length, w)}
            </Button>
          ) : null}
        </>
      }
      headline={headline}
      tone={headlineTone(live, gaps)}
      canAsk={live.length > 0 || gaps.length > 0}
      onAsk={() => askAboutFindings(filter === "all" && gaps.length > 0 ? readinessPrompt(readiness, live) : askAboutFindingsPrompt(shown.length ? shown : live))}
      empty={groups.length === 0 && shownGaps.length === 0}
    >
      {(onSettle) => (
        <>
          <GapRows gaps={shownGaps} onSettle={onSettle} />
          {groups.map((group) => {
            const sys = getSystem(group.systemId);
            const accent = systemAccent(group.systemId);
            const open = group.count > 1 && openGroups.has(group.key);
            const failed = group.issues.some((issue) => failedFixIds.has(issue.id));
            const focused = group.issues.some((issue) => issue.id === focusedIssueId);
            return (
              <li
                key={group.key}
                className={cn(rowTint(group.severity), focused && "ring-1 ring-inset ring-accent/40")}
                data-hearth-finding-group={group.code}
              >
                <div className="flex items-start gap-1 pr-3">
                  {group.count > 1 ? (
                    <Button
                      type="button"
                      variant="quiet"
                      size="icon-xs"
                      className="mt-2 ml-2 shrink-0"
                      label={open ? w.t("shell:planCheck.hideEach") : w.t("shell:planCheck.showEach")}
                      onClick={() => toggleGroup(group.key)}
                    >
                      {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
                    </Button>
                  ) : (
                    <span className="mt-3.5 ml-3 size-3.5 shrink-0" />
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-auto min-w-0 flex-1 items-start justify-start gap-3 rounded-none py-2.5 pr-2 text-left font-normal whitespace-normal"
                    onClick={() => focusGroup(group)}
                  >
                    <span
                      className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", severityDot(group.severity))}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-foreground/90">{group.title}</span>
                        <span className="text-micro text-muted-foreground/80">
                          {severityLabel(group.severity)}
                        </span>
                      </span>
                      {group.suggestion ? (
                        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                          {group.suggestion}
                        </span>
                      ) : null}
                      {group.count === 1 && group.issues[0] && group.issues[0].message !== group.title ? (
                        <span className="mt-0.5 block text-xs leading-relaxed text-foreground/70">
                          {group.issues[0].message}
                        </span>
                      ) : null}
                    </span>
                    <span
                      className="mt-0.5 shrink-0 rounded-full px-1.5 py-0.5 font-mono text-micro tracking-wide uppercase"
                      style={{
                        color: accent,
                        backgroundColor: systemAccentFill(group.systemId, 0.16),
                      }}
                    >
                      {sys?.label ?? group.systemId}
                    </span>
                  </Button>
                  <div className="mt-2 flex shrink-0 flex-col items-end gap-1">
                    {group.fixable.length > 0 ? (
                      <Button type="button" size="xs" variant="outline" onClick={() => applyGroup(group)}>
                        {group.fixLabel ?? w.t("shell:planCheck.applyFix")}
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => askAboutFindings(askAboutGroupPrompt(group))}
                      >
                        {w.t("shell:planCheck.askToFix")}
                      </Button>
                    )}
                    {!group.blocking ? (
                      <Button
                        type="button"
                        variant="quiet"
                        size="xs"
                        className="text-micro"
                        onClick={() => dismissFinding(group.key)}
                      >
                        {w.t("shell:planCheck.hideForNow")}
                      </Button>
                    ) : null}
                    {failed ? (
                      <span
                        data-hearth-fix-failed
                        className="max-w-[10rem] text-right text-micro leading-tight text-muted-foreground"
                      >
                        {w.t("shell:planCheck.fixFailed")}
                      </span>
                    ) : null}
                  </div>
                </div>
                {open ? (
                  <ul className="border-t border-border/30 bg-background/40">
                    {group.issues.map((issue) => (
                      <li key={issue.id} className="flex items-start gap-2 pr-3">
                        <Button
                          type="button"
                          variant="ghost"
                          className="h-auto min-w-0 flex-1 justify-start rounded-none px-10 py-2 text-left text-xs font-normal whitespace-normal text-foreground/80"
                          onClick={() =>
                            focusFinding({
                              elementIds: issue.elementIds,
                              levelId: issue.levelId,
                              systemId: issue.systemId,
                              issueId: issue.id,
                            })
                          }
                        >
                          {issue.message}
                        </Button>
                        {issue.fix ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            className="mt-1"
                            onClick={() => applyFix(issue)}
                          >
                            {issue.fixLabel ?? w.t("shell:planCheck.applyFix")}
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </>
      )}
    </CheckStrip>
  );
}
