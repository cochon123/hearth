"use client";

import { headlineTone } from "@/core/validation";
import { readinessPrompt, readinessStage, type Readiness, type ReadinessReason } from "@/core/readiness";
import { askAboutFindings } from "@/editor/panels/ask-findings";
import { useWords, type Words } from "@/words/use-words";
import { CheckStrip, designProblems, GapRows, useCheckedHouse } from "./plan-check-strip";

/** The engineer's check and the building approval are the company's to record, so the summary never lists them. */
const RECORDED_BY_THE_COMPANY: readonly string[] = ["engineering", "approval"];

function summaryGaps(readiness: Readiness): ReadinessReason[] {
  return readiness.reasons.filter((r) => !RECORDED_BY_THE_COMPANY.includes(r.code));
}

/**
 * One line: can this be built, and if not, how much is left. Only a problem in the design itself sounds an alarm. The rest is said calmly, and only as far as the check reaches: "no problems
 * found", never "it checks out" while the place it stands is still unknown.
 */
function summaryHeadline(readiness: Readiness, w: Words): string {
  const stage = readinessStage(readiness);
  // Hearth never says a house is ready to build. A recorded review and a building approval still to come are said as themselves.
  if (stage === "reviewed") return w.t("shell:planCheck.reviewsRecorded");
  if (stage === "approval") return w.t("shell:planCheck.approvalToCome");
  const problems = designProblems(readiness).length;
  if (problems > 0) return w.t("shell:planCheck.toFix", { count: problems });
  const open = summaryGaps(readiness).length;
  return open > 0 ? w.t("shell:planCheck.toConfirm", { count: open }) : w.t("shell:planCheck.noProblems");
}

/**
 * The Findings summary (Simple): one plain line under the house that opens the same gaps as the plan check, each with its own way to settle it, so nobody misses that the house is not buildable
 * yet. Findings are rolled into one line, never listed by discipline.
 */
export function FindingsSummary() {
  const checked = useCheckedHouse();
  const { live, readiness, gaps } = checked;
  const w = useWords();
  const open = summaryGaps(readiness);
  const stage = readinessStage(readiness);
  return (
    <CheckStrip
      checked={checked}
      compact
      headline={summaryHeadline(readiness, w)}
      tone={designProblems(readiness).length === 0 ? "clear" : headlineTone(live, gaps)}
      canAsk={live.length > 0 || gaps.length > 0 || open.length > 0}
      onAsk={() => askAboutFindings(readinessPrompt(readiness, live))}
      empty={open.length === 0}
      emptyText={stage === "approval" ? w.t("shell:planCheck.approvalStill") : undefined}
    >
      {(onSettle) => <GapRows gaps={open} onSettle={onSettle} />}
    </CheckStrip>
  );
}
