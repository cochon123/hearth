"use client";

import { useMemo, type ReactNode } from "react";
import { issueMarks, withoutDismissed, type IssueSeverity } from "@/core/validation";
import { useEditorStore } from "@/editor/store";
import { elementsBounds } from "@/editor/canvas/agent-effects";
import type { HouseModel } from "@/core/model/types";

function markColor(severity: IssueSeverity): string {
  if (severity === "error") return "var(--destructive)";
  if (severity === "warning") return "#d97706";
  return "#0284c7";
}

export function IssuePlanOverlay({
  model,
  levelId,
}: {
  model: HouseModel;
  levelId: string;
}): ReactNode {
  const expanded = useEditorStore((s) => s.issuesExpanded);
  const issues = useEditorStore((s) => s.issues);
  const dismissed = useEditorStore((s) => s.dismissedIssueKeys);
  const focusedIssueId = useEditorStore((s) => s.focusedIssueId);
  const focusFinding = useEditorStore((s) => s.focusFinding);

  const marks = useMemo(() => {
    if (!expanded) return [];
    const live = withoutDismissed(issues, new Set(dismissed));
    return issueMarks(live, { levelId });
  }, [dismissed, expanded, issues, levelId]);

  if (marks.length === 0) return null;

  return (
    <g pointerEvents="none" data-hearth-issue-overlay="">
      {marks.map((mark) => {
        const boxed = elementsBounds(model, [mark.elementId]);
        if (!boxed) return null;
        const cx = (boxed.minX + boxed.maxX) / 2;
        const cy = (boxed.minY + boxed.maxY) / 2;
        const focused = mark.issueId === focusedIssueId;
        const fill = markColor(mark.severity);
        return (
          <g key={mark.elementId}>
            <circle
              cx={cx}
              cy={cy}
              r={focused ? 90 : 70}
              fill={fill}
              opacity={focused ? 0.28 : 0.18}
            />
            <circle cx={cx} cy={cy} r={28} fill={fill} opacity={0.9} />
            <circle
              data-hearth-issue-mark={mark.severity}
              cx={cx}
              cy={cy}
              r={110}
              fill="transparent"
              pointerEvents="all"
              style={{ cursor: "pointer" }}
              onClick={(event) => {
                event.stopPropagation();
                const issue = issues.find((item) => item.id === mark.issueId);
                focusFinding({
                  elementIds: issue?.elementIds?.length ? issue.elementIds : [mark.elementId],
                  levelId: issue?.levelId ?? levelId,
                  systemId: issue?.systemId,
                  issueId: mark.issueId,
                });
              }}
            />
          </g>
        );
      })}
    </g>
  );
}
