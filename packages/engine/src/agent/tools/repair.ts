import type { ToolResult } from "@/agent/tools/result";
import type { Command } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import {
  DRAIN_DIAMETERS_MM,
  MAX_DRAIN_SLOPE_PERCENT,
  minBuildingDrainDiameter,
  minDiameterForDfu,
  minDrainSlopePercent,
} from "@/systems/plumbing/catalog";
import { drainNetwork } from "@/systems/plumbing/network";
import { minGaugeForAmps } from "@/systems/electrical/catalog";
import type { Issue } from "@/core/validation/types";
import { isIssueBlocking } from "@/core/validation";
import type { ToolContext } from "./types";
import { issuesPayload } from "./mutate";

/** One repair call applies at most this many batches and commands per batch. */
const MAX_REPAIR_BATCHES = 3;
const MAX_REPAIRS_PER_BATCH = 32;

type ElementUpdate = Extract<Command, { type: "element.update" }>;

function onlyKeys(value: object, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === keys.length && actual.every((key, index) => key === [...keys].sort()[index]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Issue.fix is a suggested action, not proof that an automatic edit is safe.
 * Keep this allowlist intentionally narrow: exact local corrections only;
 * no placement, deletion, geometry, sizing by guess, or broad batch actions.
 */
export function safeRepairForIssue(model: HouseModel, issue: Issue): ElementUpdate | null {
  const fix = issue.fix;
  if (!fix || fix.type !== "element.update" || !isRecord(fix.payload)) return null;
  if (!onlyKeys(fix.payload, ["id", "patch"])) return null;
  const id = fix.payload.id;
  const patch = fix.payload.patch;
  if (typeof id !== "string" || !issue.elementIds.includes(id) || !isRecord(patch)) return null;
  const element = model.elements[id] as
    | ({ kind?: string; runType?: string; slopePercent?: number; diameterMm?: number; breakerAmps?: number; wireGauge?: number; deviceType?: string })
    | undefined;
  if (!element) return null;

  if (issue.systemId === "plumbing" && element.kind === "plumbing.run" && element.runType === "drain") {
    if (issue.code === "plumbing.run.slope.missing") {
      return element.slopePercent == null &&
        onlyKeys(patch, ["slopePercent"]) && patch.slopePercent === 2 &&
        issue.severity === "warning"
        ? { type: "element.update", payload: { id, patch: { slopePercent: 2 } } }
        : null;
    }
    if (issue.code === "plumbing.run.slope.range") {
      const current = element.slopePercent;
      return typeof current === "number" && typeof element.diameterMm === "number" &&
        (current < minDrainSlopePercent(element.diameterMm) || current > MAX_DRAIN_SLOPE_PERCENT) &&
        onlyKeys(patch, ["slopePercent"]) && patch.slopePercent === 2 &&
        issue.severity === "error"
        ? { type: "element.update", payload: { id, patch: { slopePercent: 2 } } }
        : null;
    }
    if (issue.code === "plumbing.run.dia.toilet") {
      return typeof element.diameterMm === "number" && element.diameterMm < 75 &&
        onlyKeys(patch, ["diameterMm"]) && patch.diameterMm === 75 && issue.severity === "error"
        ? { type: "element.update", payload: { id, patch: { diameterMm: 75 } } }
        : null;
    }
    if (issue.code === "plumbing.run.dia.dfu") {
      const target = patch.diameterMm;
      // Re-derive the load the way the validator does: along the drain network, not from the issue's links.
      const info = drainNetwork(model).runs.get(id);
      const dfu = info?.dfu ?? 0;
      const toilets = info?.toilets ?? 0;
      const minimum = Math.max(
        info?.building ? minBuildingDrainDiameter(dfu, toilets) : minDiameterForDfu(dfu, toilets),
        toilets > 0 ? 75 : 38,
      );
      return typeof element.diameterMm === "number" && typeof target === "number" &&
        dfu > 0 && target === minimum && element.diameterMm + 0.05 < minimum &&
        (DRAIN_DIAMETERS_MM as readonly number[]).includes(target) &&
        onlyKeys(patch, ["diameterMm"]) && issue.severity === "error"
        ? { type: "element.update", payload: { id, patch: { diameterMm: target } } }
        : null;
    }
    if (issue.code === "plumbing.run.dia.min") {
      return typeof element.diameterMm === "number" && element.diameterMm < 38 &&
        onlyKeys(patch, ["diameterMm"]) && patch.diameterMm === 38 && issue.severity === "error"
        ? { type: "element.update", payload: { id, patch: { diameterMm: 38 } } }
        : null;
    }
  }

  if (issue.systemId === "electrical" && issue.code === "electrical.circuit.gauge" && element.kind === "electrical.circuit") {
    const target = patch.wireGauge;
    const required = typeof element.breakerAmps === "number" ? minGaugeForAmps(element.breakerAmps) : null;
    return typeof element.wireGauge === "number" && required !== null &&
      element.wireGauge > required && target === required &&
      onlyKeys(patch, ["wireGauge"]) && issue.severity === "error"
      ? { type: "element.update", payload: { id, patch: { wireGauge: required } } }
      : null;
  }

  if (
    issue.systemId === "electrical" &&
    (issue.code === "electrical.gfci.missing" || issue.code === "electrical.gfci.wet") &&
    element.kind === "electrical.device" && typeof element.deviceType === "string" &&
    element.deviceType === "receptacle"
  ) {
    return onlyKeys(patch, ["deviceType"]) && patch.deviceType === "gfci-receptacle" && issue.severity === "error"
      ? { type: "element.update", payload: { id, patch: { deviceType: "gfci-receptacle" } } }
      : null;
  }

  return null;
}

function issueKey(issue: Issue): string {
  return JSON.stringify([
    issue.id,
    issue.code ?? "",
    issue.severity,
    [...issue.elementIds].sort(),
  ]);
}

function issueState(issues: readonly Issue[]): string {
  return JSON.stringify(issues.map(issueKey).sort());
}

function commandKey(command: Command): string {
  return JSON.stringify(command);
}

function issueSummary(issue: Issue, reason: "needs-review" | "no-suggested-fix") {
  return {
    id: issue.id,
    code: issue.code,
    severity: issue.severity,
    message: issue.message,
    elementIds: issue.elementIds.slice(0, 6),
    levelId: issue.levelId,
    blocking: issue.blocking,
    reason,
  };
}

interface RepairOptions {
  systemId?: string;
  /** Only correct these findings (ids from house_validate); others are left for review. */
  issueIds?: string[];
}

/** Most remaining findings listed by name; the grouped counts cover the rest. */
const MAX_REVIEW_LISTED = 10;

/** Apply a bounded number of allowlisted corrections, checking the house after each batch. */
export async function repairHouse(ctx: ToolContext, options: RepairOptions = {}): Promise<ToolResult> {
  const validate = async () => (await ctx.validate()).filter((issue) => !options.systemId || issue.systemId === options.systemId);
  let issues = await validate();
  let attempts = 0;
  const attemptedIssueIds = new Set<string>();
  const seenStates = new Set<string>([issueState(issues)]);
  const resolvedIssueIds = new Set<string>();
  const addedIds = new Set<string>();
  const changedIds = new Set<string>();
  const removedIds = new Set<string>();
  let stoppedBecause: "clear" | "review" | "attempt-limit" | "no-progress" | "cycle" = "clear";

  while (issues.length > 0) {
    const model = ctx.getModel();
    const targets = options.issueIds ? new Set(options.issueIds) : null;
    const repairs = issues.filter((issue) => !targets || targets.has(issue.id)).flatMap((issue) => {
      const command = safeRepairForIssue(model, issue);
      return command ? [{ issue, command }] : [];
    });
    if (repairs.length === 0) {
      stoppedBecause = "review";
      break;
    }
    if (attempts >= MAX_REPAIR_BATCHES) {
      stoppedBecause = "attempt-limit";
      break;
    }

    const batch = new Map<string, Command>();
    const batchIssues = repairs.slice(0, MAX_REPAIRS_PER_BATCH);
    for (const { issue, command } of batchIssues) {
      batch.set(commandKey(command), command);
      attemptedIssueIds.add(issue.id);
    }
    attempts += 1;
    const effect = ctx.apply([...batch.values()], "Resolve clear findings");
    effect.addedIds.forEach((id) => addedIds.add(id));
    effect.changedIds.forEach((id) => changedIds.add(id));
    effect.removedIds.forEach((id) => removedIds.add(id));

    // Always check again after a batch, even when the reducer made no change.
    const before = issueState(issues);
    issues = await validate();
    const after = issueState(issues);
    const remainingKeys = new Set(issues.map(issueKey));
    for (const { issue } of batchIssues) {
      if (!remainingKeys.has(issueKey(issue))) resolvedIssueIds.add(issue.id);
    }
    if (after === before) {
      stoppedBecause = "no-progress";
      break;
    }
    if (seenStates.has(after)) {
      stoppedBecause = "cycle";
      break;
    }
    seenStates.add(after);
  }

  if (issues.length > 0 && stoppedBecause === "clear") stoppedBecause = "review";
  const clearCount = resolvedIssueIds.size;
  const ordered = [...issues.filter(isIssueBlocking), ...issues.filter((issue) => !isIssueBlocking(issue))];
  const remaining = ordered
    .slice(0, MAX_REVIEW_LISTED)
    .map((issue) => issueSummary(issue, issue.fix ? "needs-review" : "no-suggested-fix"));
  const text = clearCount === 0
    ? (issues.length === 0 ? "No findings need attention." : `No clear correction was available; ${issues.length} finding${issues.length === 1 ? "" : "s"} need review.`)
    : issues.length === 0
      ? `Resolved ${clearCount} clear finding${clearCount === 1 ? "" : "s"}. The plan is all clear.`
      : `Resolved ${clearCount} clear finding${clearCount === 1 ? "" : "s"}. ${issues.length} finding${issues.length === 1 ? "" : "s"} still need review.`;

  return {
    ok: true,
    text,
    effect: {
      addedIds: [...addedIds],
      changedIds: [...changedIds],
      removedIds: [...removedIds],
    },
    issues: issuesPayload(issues),
    data: {
      attempts,
      attemptedCount: attemptedIssueIds.size,
      resolvedIssueIds: [...resolvedIssueIds].slice(0, MAX_REVIEW_LISTED),
      remainingIssueCount: issues.length,
      stoppedBecause,
      reviewRequired: remaining,
      reviewOmitted: Math.max(0, issues.length - remaining.length),
    },
  };
}
