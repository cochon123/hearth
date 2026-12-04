import { deriveDrainage, undrainedRoofs } from "../drainage/drainage";
import { isWall } from "../model/guards";
import type { HouseModel } from "../model/types";
import { hasLot, siteSoil } from "../site/site";
import { isIssueBlocking } from "../validation/code";
import { groupIssues } from "../validation/group";
import type { Issue } from "../validation/types";
import { approvalCheck, engineeringCheck } from "./fingerprint";

export { approvalCheck, approvalFingerprint, engineeringCheck, structureFingerprint, type SignOffState } from "./fingerprint";

/**
 * What still stands between this design and the building office? The
 * answer every delivery carries: the problems the checks found, and what
 * Hearth was never told and so had to assume. Someone experimenting can
 * ignore all of it and still export; the exported set then says plainly
 * what is open.
 *
 * Hearth never says a house is ready to build. Sign-offs the person
 * records are printed as reviews ("Reviewed by …"), and every drawing keeps
 * its "Not for construction" notice whatever is recorded.
 */

/**
 * - `problem`: the checks found something that has to change.
 * - `context`: something about the place is unknown, so Hearth assumed it.
 * - `review`: worth a look, but not a reason on its own to stop.
 */
export type ReadinessKind = "problem" | "context" | "review";

export interface ReadinessReason {
  code: string;
  kind: ReadinessKind;
  title: string;
  detail: string;
  /** How it reads inside a one-line summary, e.g. "location not set". */
  short?: string;
}

export interface Readiness {
  /**
   * Nothing found, nothing assumed, and both reviews recorded. Never a
   * claim the house can be built: the drawings still say not for construction.
   */
  clear: boolean;
  /** Problems or missing context: worth stopping to ask before an export. */
  needsAttention: boolean;
  reasons: ReadinessReason[];
  /** Recorded sign-offs, as printed: "Reviewed by {name} ({role}), {date}". */
  reviews?: string[];
}

function listTitles(issues: readonly Issue[], max: number): string {
  const titles = groupIssues(issues).map((g) => (g.count > 1 ? `${g.title} (${g.count})` : g.title));
  const shown = titles.slice(0, max);
  const more = titles.length - shown.length;
  return `${shown.join("; ")}${more > 0 ? `; and ${more} more` : ""}.`;
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

/**
 * Where the house stands on its way to the building office:
 * - `design`: something still has to be fixed, told or checked.
 * - `approval`: the design is complete; only the building office's approval
 *   is missing, so the drawings go to it, marked for approval.
 * - `reviewed`: both reviews are recorded. The drawings still say not for
 *   construction: Hearth does not clear anything to build.
 */
export type ReadinessStage = "design" | "approval" | "reviewed";

export function readinessStage(readiness: Readiness): ReadinessStage {
  if (readiness.clear) return "reviewed";
  return readiness.reasons.length > 0 && readiness.reasons.every((r) => r.code === "approval") ? "approval" : "design";
}

/** Happen outside Hearth, usually from these very drawings, so they never stop an export on their own. */
const OUTSIDE_HEARTH = new Set(["engineering", "approval"]);

export function constructionReadiness(model: HouseModel, issues: readonly Issue[]): Readiness {
  const reasons: ReadinessReason[] = [];
  const settings = model.settings;
  const walls = Object.values(model.elements).some(isWall);

  if (!walls) {
    reasons.push({
      code: "sketch",
      kind: "problem",
      title: "This is still a sketch",
      short: "still a sketch",
      detail: "There are no walls yet, so there is nothing a builder could build.",
    });
  }

  const blocking = issues.filter(isIssueBlocking);
  if (blocking.length) {
    reasons.push({
      code: "problems",
      kind: "problem",
      title: `${plural(blocking.length, "problem still needs", "problems still need")} a fix`,
      detail: listTitles(blocking, 6),
    });
  }

  if (!settings?.location?.country) {
    reasons.push({
      code: "location",
      kind: "context",
      title: "Where the house will stand is not set",
      short: "location not set",
      detail:
        "The climate, the building rules, how deep the footings go, how big the gutters are and how much insulation the walls need were all assumed.",
    });
  }

  const site = settings?.site;
  if (!hasLot(site)) {
    reasons.push({
      code: "lot",
      kind: "context",
      title: "There is no lot",
      short: "no lot yet",
      detail:
        "Without the lot lines, the setbacks, the street side and north, there is no site plan and nobody can check the house fits where it will stand.",
    });
  }

  if (siteSoil(site) === "unknown") {
    reasons.push({
      code: "soil",
      kind: "context",
      title: "The ground has not been described",
      short: "ground not described",
      detail: "The footings assume firm ground. A soil report can make them wider or deeper.",
    });
  }

  if (!site?.water || !site?.waste) {
    reasons.push({
      code: "services",
      kind: "context",
      title: "Where water comes from and where waste goes is not set",
      short: "water and waste not set",
      detail: "Town water or a well, a sewer or a septic system: each changes the plumbing outside the house.",
    });
  }

  // Gutters and downpipes are designed like the footings (core/drainage);
  // a roof Hearth cannot drain is something to change on the plan.
  const undrained = walls ? undrainedRoofs(deriveDrainage(model)) : [];
  if (undrained.length) {
    const first = undrained[0]!;
    reasons.push({
      code: "drainage",
      kind: "problem",
      title: undrained.length === 1 ? `Rain has nowhere to go off ${first.roofName ?? "a roof"}` : `Rain has nowhere to go off ${undrained.length} roofs`,
      short: "roof drainage",
      detail: `${first.problem} Change the roof's shape or slope so it falls to an open edge.`,
    });
  }

  // Every member size comes from rules of thumb (core/structure/sizing), so
  // only the person saying a named engineer confirmed this structure clears it.
  const check = walls ? engineeringCheck(model) : "confirmed";
  if (check !== "confirmed") {
    reasons.push({
      code: "engineering",
      kind: "context",
      title:
        check === "outdated"
          ? "The structure changed after the engineer checked it"
          : "No structural engineer has checked it yet",
      short: check === "outdated" ? "engineer's check out of date" : "not checked by an engineer",
      detail:
        check === "outdated"
          ? "The engineer confirmed an earlier version of the house. Ask them to look at the beams, joists and footings again before anyone builds."
          : "Hearth sized the beams, joists and footings by rule of thumb. A structural engineer has to confirm them before anyone builds.",
    });
  }

  // The building office approves the drawings Hearth makes, so this is
  // always the last thing before building, recorded by the person.
  const approval = walls ? approvalCheck(model) : "confirmed";
  if (approval !== "confirmed") {
    reasons.push({
      code: "approval",
      kind: "context",
      title:
        approval === "outdated"
          ? "The house changed after the building office approved it"
          : "The building office has not approved it yet",
      short: approval === "outdated" ? "approval out of date" : "not approved yet",
      detail:
        approval === "outdated"
          ? "The approval was for an earlier version. Send the changed drawings to the building office and record the new approval before anyone builds."
          : "Send the drawings to the local building office. Once it approves the house, record the approval number here before anyone builds.",
    });
  }

  const review = issues.filter((issue) => !isIssueBlocking(issue) && issue.severity === "warning");
  if (review.length) {
    reasons.push({
      code: "review",
      kind: "review",
      title: `${plural(review.length, "thing is", "things are")} worth a look`,
      detail: listTitles(review, 5),
    });
  }

  const reviews = recordedReviews(model).map(reviewLine);
  return {
    clear: reasons.length === 0,
    needsAttention: reasons.some((r) => r.kind !== "review" && !OUTSIDE_HEARTH.has(r.code)),
    reasons,
    ...(reviews.length ? { reviews } : {}),
  };
}

/** A sign-off the person recorded that still matches the house. */
export interface RecordedReview {
  name: string;
  role: string;
  date?: string;
}

/** The engineer's check and the building approval, when recorded for the house as it is now. */
export function recordedReviews(model: HouseModel): RecordedReview[] {
  const out: RecordedReview[] = [];
  const engineering = model.settings?.engineering;
  if (engineering?.engineer && engineeringCheck(model) === "confirmed") {
    out.push({ name: engineering.engineer.trim(), role: "structural engineer", date: engineering.confirmedOn });
  }
  const approval = model.settings?.approval;
  if (approval?.reference && approvalCheck(model) === "confirmed") {
    out.push({ name: "the building office", role: `approval ${approval.reference.trim()}`, date: approval.approvedOn });
  }
  return out;
}

/** "{name} ({role}), {date}": what goes under a title block's "Reviewed by". */
export function reviewText(review: RecordedReview): string {
  return `${review.name} (${review.role})${review.date ? `, ${review.date}` : ""}`;
}

/** "Reviewed by {name} ({role}), {date}". */
export function reviewLine(review: RecordedReview): string {
  return `Reviewed by ${reviewText(review)}`;
}

/**
 * What stops a build that is not a plan finding: still a sketch, or something
 * Hearth was never told. Plan check lists these next to its findings so it
 * never says "clear" while the export dialog says "not ready".
 */
export function readinessGaps(readiness: Readiness): ReadinessReason[] {
  return readiness.reasons.filter((r) => r.kind !== "review" && r.code !== "problems");
}

/** Only the person can say an engineer has checked the structure. */
const ENGINEERING_ASK =
  "Tell me what a structural engineer will need from this house and what they will check. Do not mark it as checked: only I can, once they have.";

/** Only the person can say the building office approved it. */
const APPROVAL_ASK =
  "Tell me what the local building office will want with these drawings and what it will look at. Do not mark it as approved: only I can, once it has.";

/** What the design partner is asked to do about one gap. */
export function readinessGapPrompt(reason: ReadinessReason): string {
  if (reason.code === "engineering") return `${reason.title}. ${reason.detail}\n${ENGINEERING_ASK}`;
  if (reason.code === "approval") return `${reason.title}. ${reason.detail}\n${APPROVAL_ASK}`;
  if (reason.kind === "context") {
    return `${reason.title}. ${reason.detail}\nAsk me for it, then set it on the house.`;
  }
  return `${reason.title}. ${reason.detail}\nPlease fix this.`;
}

export const NOT_READY_HEADING = "Not ready for construction";

/** The notice every drawing keeps, and every sheet's issue box, whatever has been recorded. */
export const NOT_FOR_CONSTRUCTION = "Not for construction";

export const NOT_READY_LEAD =
  "Roughly, this is not good to build from yet, because:";

export const APPROVAL_HEADING = "Issued for building approval";

export const APPROVAL_LEAD =
  "Hearth's checks are clear. Send the drawings to the building office; they stay not for construction. Still to come:";

export const REVIEWED_LEAD =
  "Hearth's checks are clear and the reviews below are recorded. Hearth's drawings are for review and approval, never for construction: build from the set the building office approves.";

/** Heading and lead of the notice every delivery carries. */
export function readinessNotice(readiness: Readiness): { heading: string; lead: string } {
  const stage = readinessStage(readiness);
  if (stage === "reviewed") return { heading: NOT_FOR_CONSTRUCTION, lead: REVIEWED_LEAD };
  return stage === "approval"
    ? { heading: APPROVAL_HEADING, lead: APPROVAL_LEAD }
    : { heading: NOT_READY_HEADING, lead: NOT_READY_LEAD };
}

/** Plain lines for text deliveries (build sheet, CAD drawing). */
export function readinessLines(readiness: Readiness): string[] {
  const notice = readinessNotice(readiness);
  return [
    notice.heading.toUpperCase(),
    notice.lead,
    ...readiness.reasons.map((r) => `- ${r.title}. ${r.detail}`),
    ...(readiness.reviews ?? []),
  ];
}

/** What the design partner is asked to do about it. */
export function readinessPrompt(readiness: Readiness, issues: readonly Issue[]): string {
  const lines = ["Please work through what is still open on this house before it goes to the building office."];
  const problems = groupIssues(issues.filter(isIssueBlocking));
  if (problems.length) {
    lines.push("Fix these plan problems:");
    for (const group of problems.slice(0, 8)) {
      lines.push(`- ${group.title}${group.suggestion ? ` Next: ${group.suggestion}` : ""}`);
    }
  }
  const drawn = readiness.reasons.filter((r) => r.kind === "problem" && r.code !== "problems" && r.code !== "sketch");
  for (const reason of drawn) lines.push(`${reason.title}. ${reason.detail}`);
  const context = readiness.reasons.filter((r) => r.kind === "context" && !OUTSIDE_HEARTH.has(r.code));
  if (context.length) {
    lines.push("These are still unknown. Ask me for them, then set them on the house:");
    for (const reason of context) lines.push(`- ${reason.title}`);
  }
  const engineering = readiness.reasons.find((r) => r.code === "engineering");
  if (engineering) lines.push(`${engineering.title}. ${ENGINEERING_ASK}`);
  const approval = readiness.reasons.find((r) => r.code === "approval");
  if (approval) lines.push(`${approval.title}. ${APPROVAL_ASK}`);
  const review = groupIssues(issues.filter((i) => !isIssueBlocking(i) && i.severity === "warning"));
  if (review.length) {
    lines.push("Also worth a look:");
    for (const group of review.slice(0, 6)) lines.push(`- ${group.title}`);
  }
  return lines.join("\n");
}
