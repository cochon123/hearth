import type { ToolResult } from "@/agent/tools/result";
import { incomingCommandError } from "@/core/commands/incoming";
import type { Command } from "@/core/commands/types";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import {
  countBySeverity,
  findingsSummary,
  groupIssues,
  isIssueBlocking,
  type Issue,
} from "@/core/validation";
import type { ToolContext } from "./types";
import { formatArea, formatLength } from "@/core/geometry/units";
import { isRoom } from "@/core/model/guards";
import { roomAreaMm2 } from "@/core/model/queries";
import { nameStep, stepSentence } from "./step-names";

/** Live drawing paints this many new items per frame. */
export const DRAW_APPLY_CHUNK = 8;

interface IssuesPayloadOptions {
  /** Most groups to list. */
  groups?: number;
  /** Most element ids per group. */
  ids?: number;
  /** Include each group's suggested next step. */
  suggestions?: boolean;
}

/** Brief findings for a change: counts and the leading groups, no advice. */
export const CHANGE_ISSUES: IssuesPayloadOptions = { groups: 5, ids: 4, suggestions: false };

export function issuesPayload(issues: Issue[], options: IssuesPayloadOptions = {}): NonNullable<ToolResult["issues"]> {
  const counts = countBySeverity(issues);
  const groups = groupIssues(issues).slice(0, options.groups ?? 12);
  const ids = options.ids ?? 12;
  return {
    errors: counts.error,
    warnings: counts.warning,
    info: counts.info,
    blocking: issues.filter(isIssueBlocking).length,
    sample: groups.map((group) =>
      group.count > 1 ? `${group.title} (${group.count})` : group.title,
    ),
    groups: groups.map((group) => ({
      code: group.code,
      severity: group.severity,
      title: group.title,
      count: group.count,
      ...(options.suggestions === false ? {} : { suggestion: group.suggestion }),
      elementIds: group.elementIds.slice(0, ids),
      levelId: group.levelId,
      blocking: group.blocking,
    })),
  };
}

export function issuesResultText(issues: Issue[]): string {
  const counts = countBySeverity(issues);
  if (counts.error + counts.warning + counts.info === 0) return "Checked the plan · all clear";
  return `Checked the plan · ${findingsSummary(issues)}`;
}

function rejectIncoming(ctx: ToolContext, commands: Command[]): ToolResult | null {
  const model = ctx.getModel();
  // A later command may place elements on a storey this same step is adding.
  const levelIds = new Set(model.levels.map((level) => level.id));
  for (const command of commands) {
    const reason = incomingCommandError(model, command, levelIds);
    if (reason) return { ok: false, text: reason };
    if (command.type === "level.add" && typeof command.payload.level.id === "string") {
      levelIds.add(command.payload.level.id);
    } else if (command.type === "level.remove") {
      levelIds.delete(command.payload.id);
    }
  }
  return null;
}

/**
 * The size each added or changed room now has, as the model should report
 * it: read from the house, not from what the change was meant to do.
 */
export function roomSizesAfter(ctx: ToolContext, effect: { addedIds: string[]; changedIds: string[] }): string[] {
  const model = ctx.getModel();
  const units = ctx.units?.() ?? "metric";
  const out: string[] = [];
  for (const id of [...effect.addedIds, ...effect.changedIds]) {
    const room = model.elements[id];
    if (!room || !isRoom(room) || room.polygon.length < 3) continue;
    const xs = room.polygon.map((p) => p.x);
    const ys = room.polygon.map((p) => p.y);
    const w = Math.max(...xs) - Math.min(...xs);
    const d = Math.max(...ys) - Math.min(...ys);
    out.push(`${room.name ?? id}: ${formatLength(w, units)} × ${formatLength(d, units)} overall, ${formatArea(roomAreaMm2(room), units)}`);
    if (out.length >= 8) break;
  }
  return out;
}

async function mutationResult(
  ctx: ToolContext,
  before: HouseModel,
  effect: ReturnType<ToolContext["apply"]>,
  label: string,
  text: string,
  sentence?: string,
): Promise<ToolResult> {
  const issues = await (ctx.validateAfterMutation ? ctx.validateAfterMutation() : ctx.validate());
  const roomSizes = roomSizesAfter(ctx, effect);
  const named = nameStep(before, ctx.getModel(), effect);
  // Words that only repeat the step's title ("Add fixture") say what it did
  // instead, on the timeline; the design partner keeps its own words.
  const said = sentence ?? (text === label ? stepSentence(label, named) : null);
  const changes = named || said ? { ...named, ...(said ? { sentence: said } : {}) } : undefined;
  return {
    ok: true,
    text,
    effect: {
      ...effect,
      focusIds: effect.addedIds.length > 0 ? effect.addedIds : undefined,
    },
    ...(changes ? { changes } : {}),
    ...(issues ? { issues: issuesPayload(issues, CHANGE_ISSUES) } : {}),
    ...(roomSizes.length ? { data: { roomSizes } } : {}),
  };
}

/** `sentence` is how the timeline says the step, when the person would say it differently from `text`. */
export async function runMutating(
  ctx: ToolContext,
  commands: Command[],
  label: string,
  text: string,
  sentence?: string,
): Promise<ToolResult> {
  if (commands.length === 0) {
    // Already in place: a success that changed nothing, not a failed action.
    return { ok: true, text: "Nothing needed changing; it is already in place.", modelChanged: false };
  }
  const rejected = rejectIncoming(ctx, commands);
  if (rejected) return rejected;
  const before = ctx.getModel();
  const effect = ctx.apply(commands, label);
  return mutationResult(ctx, before, effect, label, text, sentence);
}

/** Let the screen paint between pieces of a large placement. No screen: no wait. */
export function yieldDrawFrame(ctx: ToolContext): Promise<void> {
  return ctx.nextFrame?.() ?? Promise.resolve();
}

function batchPayload(command: Command): {
  add: HouseElement[];
  update: { id: string; patch: Record<string, unknown> }[];
  remove: string[];
} | null {
  if (command.type !== "elements.batch") return null;
  const payload = command.payload as {
    add?: HouseElement[];
    update?: { id: string; patch: Record<string, unknown> }[];
    remove?: string[];
  };
  return {
    add: payload.add ?? [],
    update: payload.update ?? [],
    remove: payload.remove ?? [],
  };
}

/** Apply large live batches a few items per frame so the house can keep painting. */
export async function runMutatingDrawn(
  ctx: ToolContext,
  commands: Command[],
  label: string,
  text: string,
): Promise<ToolResult> {
  const rejected = rejectIncoming(ctx, commands);
  if (rejected) return rejected;
  const batch = commands.length === 1 ? batchPayload(commands[0]!) : null;
  if (!batch || batch.add.length <= DRAW_APPLY_CHUNK) {
    return runMutating(ctx, commands, label, text);
  }
  const before = ctx.getModel();
  const addedIds: string[] = [];
  const changedIds: string[] = [];
  const removedIds: string[] = [];
  for (let i = 0; i < batch.add.length; i += DRAW_APPLY_CHUNK) {
    const slice = batch.add.slice(i, i + DRAW_APPLY_CHUNK);
    const last = i + DRAW_APPLY_CHUNK >= batch.add.length;
    const effect = ctx.apply(
      [
        {
          type: "elements.batch",
          payload: {
            add: slice,
            update: last ? batch.update : undefined,
            remove: last ? batch.remove : undefined,
          },
        },
      ],
      label,
    );
    addedIds.push(...effect.addedIds);
    changedIds.push(...effect.changedIds);
    removedIds.push(...effect.removedIds);
    if (!last) await yieldDrawFrame(ctx);
  }
  return mutationResult(ctx, before, { addedIds, changedIds, removedIds }, label, text);
}

export function asCommand(type: string, payload: unknown): Command {
  return { type, payload } as Command;
}

export function forbiddenCopy(text: string): boolean {
  return /(?:\bdiff\b|\bterminal\b|\bworktree\b|\brepo\b|\bfile\b|\bcommand\b|\btool call\b|\bJSON\b)/i.test(
    text,
  );
}
