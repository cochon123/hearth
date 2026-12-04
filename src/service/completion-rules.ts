import type { HouseModel } from "@/core/model/types";
import type { Issue } from "@/core/validation/types";
import { isIssueBlocking } from "@/core/validation";
import { isDoor, isRoom } from "@/core/model/guards";
import { constructionReadiness, readinessStage } from "@/core/readiness";
import { doorRoomLinks } from "@/systems/architecture/plan-facts";
import { HOUSE_CONTEXT_LEAD, buildHouseContext } from "@/agent/prompt";
import type { UserInputPart } from "@/agent/contracts";

const MAX_REPAIR_CONTINUATIONS = 2;

const PLAN_CHECK_ID_PREFIX = "completion_check_";

/** Hearth's own end-of-turn plan check, kept apart from the AI's reply. */
export function isPlanCheckItemId(id: string): boolean {
  return id.startsWith(PLAN_CHECK_ID_PREFIX);
}

/** Avoid treating an empty validator result as a finished whole-house design. */
export function wholeHouseBrief(parts: { type: string; text?: string }[]): boolean {
  const text = parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join(" ")
    .toLowerCase();
  return /\b(whole|entire|complete|full)\s+(house|home|building)\b/.test(text) ||
    /\b(design|build|create|plan|make|want|need|like|imagine|draw|sketch)\b.{0,80}\b(house|home|cabin|villa|building|dwelling)\b/.test(text);
}

export function designCompletionNote(
  model: HouseModel,
  issues: Issue[],
  options: { wholeHouse: boolean },
): string | null {
  const attention = issues.filter(
    (issue) => issue.severity === "error" || issue.severity === "warning" || isIssueBlocking(issue),
  );
  // Counted the way plan check speaks: what needs a fix, and what is worth a look.
  const counts = {
    fix: attention.filter((issue) => issue.severity === "error" || isIssueBlocking(issue)).length,
    look: attention.filter((issue) => issue.severity !== "error" && !isIssueBlocking(issue)).length,
  };
  const notes: string[] = [];

  if (options.wholeHouse) {
    const elements = Object.values(model.elements);
    const missing: string[] = [];
    if (!model.levels.length) missing.push("a storey");
    const residentialRooms = new Set(["living", "dining", "kitchen", "bedroom"]);
    if (!elements.some((element) => isRoom(element) && residentialRooms.has(element.roomType))) {
      missing.push("an enclosed residential room");
    }
    if (!elements.some((element) => element.kind === "wall")) missing.push("walls");
    if (!elements.some((element) => element.kind === "door")) missing.push("a doorway");
    if (missing.length) {
      notes.push(`The plan is still an early sketch: it needs ${joinNatural(missing)} before it can count as a complete house design.`);
    }
    // Same reasons and stage as plan check and the drawings, so they never disagree.
    const readiness = constructionReadiness(model, issues);
    const stage = readinessStage(readiness);
    const has = (code: string) => readiness.reasons.some((r) => r.code === code);
    const unknown = readiness.reasons
      .filter((r) => r.kind === "context" && r.code !== "engineering" && r.code !== "approval")
      .map((r) => sentence(r.title));
    const drainage = readiness.reasons.find((r) => r.code === "drainage");
    const roofs = Object.values(model.elements).some((element) => element.kind === "roof");
    // Hearth never says a house can be built: sign-offs read as reviews, and the drawings stay not for construction.
    const reviews = readiness.reviews?.length ? `${readiness.reviews.join("; ")}.` : "";
    notes.push([
      stage === "reviewed"
        ? "Hearth's checks are clear and the reviews are recorded. The drawings stay not for construction: build from the set the building office approves."
        : stage === "approval"
          ? "Hearth's checks are clear, so the drawings can go to the building office for approval. They stay not for construction."
          : "Not for construction: some of the design is still open.",
      reviews,
      has("engineering") ? "Structure and footings are sized from rules of thumb, so an engineer still has to confirm them, the ground and the foundations." : "",
      drainage
        ? `${sentence(drainage.title)} ${drainage.detail}`
        : roofs
          ? "Gutters and downpipes are sized from each roof's area and slope and the local rain."
          : "",
      stage === "design" && has("approval") ? "The building office still has to approve the house against its local rules." : "",
      ...unknown,
    ].filter(Boolean).join(" "));
  }

  if (attention.length) {
    const summary = [
      counts.fix ? `${counts.fix} ${counts.fix === 1 ? "needs" : "need"} a fix` : "",
      counts.look ? `${counts.look} ${counts.look === 1 ? "is" : "are"} worth a look` : "",
    ].filter(Boolean).join(" and ");
    const kinds = commonFindings(attention);
    const shown = kinds.slice(0, 3).map(({ title, count }) => count > 1 ? `${title} (${count})` : title);
    const others = kinds.length - shown.length;
    if (others > 0) shown.push(`${others} other kind${others === 1 ? "" : "s"}`);
    notes.push(`Still open: ${summary || "a few findings"}.${shown.length ? ` Most common: ${joinNatural(shown)}.` : ""}`);
  }

  if (!notes.length) return null;
  return notes.join("\n\n");
}

/** Findings by title, most frequent first, so hundreds of repeats read as one line. */
function commonFindings(issues: Issue[]): { title: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    const title = (issue.title ?? issue.message).trim().replace(/[.\s]+$/, "");
    if (title) counts.set(title, (counts.get(title) ?? 0) + 1);
  }
  return [...counts].map(([title, count]) => ({ title, count })).sort((a, b) => b.count - a.count);
}

function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** Same finding on the same elements, across two checks of the house. */
export function findingKey(issue: Issue): string {
  return `${issue.code ?? issue.id}|${[...(issue.elementIds ?? [])].sort().join(",")}|${issue.levelId ?? ""}`;
}

/**
 * Findings on the house now that were not on it when the request began.
 * The plan check answers for the person's request: a rename must not turn
 * into repairing everything the house already had.
 */
const SEVERITY_RANK: Record<string, number> = { info: 0, warning: 1, error: 2 };

/** What the plan check remembers of a finding the house had before a request. */
export interface BaselineFinding {
  key: string;
  severity: Issue["severity"];
  blocking: boolean;
}

/** Compact enough to keep with a turn's checkpoint across a reload. */
export function baselineOf(issues: readonly Issue[]): BaselineFinding[] {
  return issues.map((issue) => ({ key: findingKey(issue), severity: issue.severity, blocking: isIssueBlocking(issue) }));
}

export function introducedFindings(issues: Issue[], baseline: readonly BaselineFinding[] | undefined): Issue[] {
  if (!baseline) return issues;
  const before = new Map(baseline.map((finding) => [finding.key, finding]));
  return issues.filter((issue) => {
    const was = before.get(findingKey(issue));
    if (!was) return true;
    // A finding the request made blocking or more severe is the request's
    // (a lift that becomes required once a fourth storey is added).
    return (isIssueBlocking(issue) && !was.blocking) ||
      (SEVERITY_RANK[issue.severity] ?? 0) > (SEVERITY_RANK[was.severity] ?? 0);
  });
}

/** What an edit left worse in the layout, in words the design partner can act on. */
export interface LayoutRegression {
  text: string;
  elementIds: string[];
}

/**
 * Layout findings an edit to rooms, walls, doors, windows and furniture can
 * fix. Services, structure sizing and the envelope are left to the people who
 * draw them; a design partner without those actions cannot repair them.
 */
const LAYOUT_FINDING = /^(arch\.(circulation|room|norms|life\.(door|egress)|stair\.fit|spatial\.(solid-clash|post-clash|wall-penetration|door-swing|door-passage|door-landing|panel-clearance))|furnishings\.appliance)/;

/**
 * Layout problems the edit from `before` to `after` introduced: new findings
 * of the kinds above, and doors left as they were that now open into a
 * different room (a new pantry built in front of the laundry's door). A
 * finding the house already had is not the edit's.
 */
export function layoutRegressions(input: {
  before: HouseModel;
  after: HouseModel;
  issuesBefore: readonly Issue[];
  issuesAfter: Issue[];
}): LayoutRegression[] {
  const findings = introducedFindings(input.issuesAfter, baselineOf(input.issuesBefore))
    .filter((issue) => issue.severity !== "info" && LAYOUT_FINDING.test(issue.code ?? issue.id))
    .map((issue) => ({
      text: [issue.title, issue.message, issue.suggestion].filter(Boolean).map((part) => sentence(part!)).join(" "),
      elementIds: [...(issue.elementIds ?? [])],
    }));
  const linksBefore = doorRoomLinks(input.before);
  const linksAfter = doorRoomLinks(input.after);
  const doors: LayoutRegression[] = [];
  for (const [doorId, roomsAfter] of linksAfter) {
    const door = input.after.elements[doorId];
    const was = input.before.elements[doorId];
    const roomsBefore = linksBefore.get(doorId);
    // A door the edit moved or reshaped was placed on purpose.
    if (!door || !isDoor(door) || !was || !roomsBefore || JSON.stringify(was) !== JSON.stringify(door)) continue;
    // Only a room the door did not open into before counts, matched by id and by name so a room
    // redrawn under a new id is not new. A shared opening that stops touching a room that shrank is fine.
    const gained = roomsAfter.filter((room) =>
      !roomsBefore.some((was) => was.id === room.id || (was.name ?? was.id) === (room.name ?? room.id)));
    if (!gained.length) continue;
    const names = (rooms: readonly { id: string; name?: string }[]) =>
      rooms.length ? joinNatural(rooms.map((room) => `“${room.name ?? room.id}”`)) : "no room";
    doors.push({
      text: `“${door.name ?? door.id}” used to open between ${names(roomsBefore)}; it now opens between ${names(roomsAfter)}. Keep it opening where it did unless the request is to change that.`,
      elementIds: [doorId, ...new Set([...roomsBefore, ...roomsAfter].map((room) => room.id))],
    });
  }
  return [...findings, ...doors];
}

/**
 * Only blocking findings the request introduced earn a follow-up turn;
 * everything else is the design partner's own judgment. When the caller
 * passes the count from the previous follow-up, one that did not reduce it
 * ends the loop (edits); whole-house passes omit it, since putting services
 * in can raise the count on the way to clearing it.
 */
export function shouldContinueRepair(
  issues: Issue[],
  count: number,
  modelChanged = true,
  previousBlocking?: number,
): boolean {
  const blocking = issues.filter(isIssueBlocking).length;
  if (previousBlocking !== undefined && blocking >= previousBlocking) return false;
  return blocking > 0 && count < MAX_REPAIR_CONTINUATIONS && modelChanged;
}

export function needsCompletionCheck(mutated: boolean, wholeHouse: boolean): boolean {
  return mutated || wholeHouse;
}

export function referenceImagesForAudit(parts: UserInputPart[]): Extract<UserInputPart, { type: "image" }>[] {
  return parts.filter((part): part is Extract<UserInputPart, { type: "image" }> => part.type === "image");
}

/** Keep repair directions inside the hidden house snapshot, never a chat bubble. */
export function buildRepairContinuationContext(
  model: HouseModel,
  issues: Issue[],
  originalBrief: UserInputPart[],
): string {
  const base = buildHouseContext(model, {});
  const separator = base.indexOf("\n");
  if (!base.startsWith(`${HOUSE_CONTEXT_LEAD}\n`) || separator < 0) {
    throw new Error("The house snapshot could not be prepared for a design repair.");
  }
  const snapshotValue: unknown = JSON.parse(base.slice(separator + 1));
  if (typeof snapshotValue !== "object" || snapshotValue === null || !("house" in snapshotValue)) {
    throw new Error("The house snapshot is missing its house summary.");
  }
  const snapshot = snapshotValue as Record<string, unknown>;
  const brief = originalBrief.flatMap((part) => {
    if (part.type === "text") return [part.text];
    if (part.type === "mention") return [`${part.kind}: ${part.label}`];
    if (part.type === "image") return [`Attached image: ${part.name}`];
    if (part.type === "file") return [`Attached file: ${part.name}, available at ${part.path}`];
    return [];
  }).join("\n");
  const findings = issues.filter(isIssueBlocking).map((issue) => ({
    id: issue.id,
    code: issue.code,
    severity: issue.severity,
    title: issue.title,
    message: issue.message,
    suggestion: issue.suggestion,
    elementIds: issue.elementIds,
    levelId: issue.levelId,
  }));
  return `${HOUSE_CONTEXT_LEAD}\n${JSON.stringify({
    ...snapshot,
    internalRepair: {
      instruction: "Continue the person's original design request using the current house shown above. Compare the requested spaces, relationships, and functional equipment against the actual modeled elements. Identify concrete omissions from the request; do not infer completion from room labels, your earlier text, or a clean validator result. Resolve every explicit omission, listed blocking finding, and physical coordination clash with Hearth design elements. Preserve the request and existing work. Call house_validate after changes. If a requirement is ambiguous or cannot be resolved without guessing, leave it unresolved and state the exact limitation in your final answer.",
      originalBrief: brief,
      programAudit: true,
      unresolvedFindings: findings,
    },
  })}`;
}

function joinNatural(items: string[]): string {
  if (items.length < 2) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`;
}


/** How many times a request whose changes did not fit what the person did meanwhile is begun again before it is thrown away. */
export const MAX_MERGE_REPAIRS = 2;

/**
 * The follow-up for a turn whose changes could not be added to the person's house because they edited the same part meanwhile (stage 5: the turn works on a branch of the house, and merges when it ends).
 * The turn has been begun again on the person's current house with its own steps applied to it; `changedIds` are the parts they touched, `notApplied` the steps that no longer apply. Kept inside the
 * hidden house snapshot, never a chat bubble.
 */
export function buildMergeRepairContext(
  model: HouseModel,
  stop: { changedIds: readonly string[]; notApplied: readonly string[] },
  originalBrief: UserInputPart[],
): string {
  const base = buildHouseContext(model, {});
  const separator = base.indexOf("\n");
  if (!base.startsWith(`${HOUSE_CONTEXT_LEAD}\n`) || separator < 0) {
    throw new Error("The house snapshot could not be prepared for a repair.");
  }
  const snapshotValue: unknown = JSON.parse(base.slice(separator + 1));
  if (typeof snapshotValue !== "object" || snapshotValue === null || !("house" in snapshotValue)) {
    throw new Error("The house snapshot is missing its house summary.");
  }
  const brief = originalBrief.flatMap((part) => {
    if (part.type === "text") return [part.text];
    if (part.type === "mention") return [`${part.kind}: ${part.label}`];
    if (part.type === "image") return [`Attached image: ${part.name}`];
    if (part.type === "file") return [`Attached file: ${part.name}, available at ${part.path}`];
    return [];
  }).join("\n");
  return `${HOUSE_CONTEXT_LEAD}\n${JSON.stringify({
    ...(snapshotValue as Record<string, unknown>),
    internalRepair: {
      instruction: "The person changed the house while you were working, and some of your changes could not be added to their version as they were, because they touched the same parts. Your work has been applied again to the person's current house, shown above. Look at the parts named in changedWhileYouWorked and at each step in notApplied: make what the person asked for fit what they changed, and keep their changes. Do not undo or move what they edited.",
      originalBrief: brief,
      changedWhileYouWorked: stop.changedIds,
      notApplied: stop.notApplied,
    },
  })}`;
}
