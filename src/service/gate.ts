/**
 * The end-of-pass check of a turn, as the service makes it (step 6, slice 2b-3d, first part). What the studio's `use-agent.ts` does when the AI says it is done: look at what the turn left, against what the house
 * had before the request, and say what is worse (the findings the request introduced), whether a small safe repair is worth doing, whether a follow-up turn is, and what the person is told. The rules are the
 * studio's own (`completion-rules.ts`, React-free) and are used as they are: this file only holds the turn's two houses (before and after) in one place, so that the check can run where the turn is.
 */
import type { HouseModel } from "@/core/model/types";
import type { Issue } from "@/core/validation/types";
import { isIssueBlocking } from "@/core/validation";
import { baselineOf, designCompletionNote, introducedFindings, needsCompletionCheck, shouldContinueRepair, type BaselineFinding } from "@/service/completion-rules";

export interface GateInput {
  /** The person's house as it is now, and the house the merge would give (theirs with the turn's branch applied): what the request would introduce is the difference. */
  before: HouseModel;
  after: HouseModel;
  /** Did the turn change anything? A turn that did not is not checked (unless it is a whole house). */
  changed: boolean;
  /** A whole house is answered for by every finding; an edit for its own. */
  wholeHouse: boolean;
  /** How many follow-ups of this request have been made, and how many blocking findings the last one began with (for an edit: one that did not reduce them ends the loop). */
  count: number;
  previousBlocking?: number;
  validate: (model: HouseModel) => Issue[];
}

export interface GateVerdict {
  /** False where nothing was changed: there was nothing to check. */
  checked: boolean;
  /** Findings the request introduced, and how many of them block. */
  introduced: number;
  blocking: number;
  /** The ids of the blocking findings the request introduced: what a small safe repair (`house_repair`) is asked to correct. */
  blockingIds: string[];
  /** The sentence the person is told, or null. */
  note: string | null;
  /** A follow-up turn is worth it. */
  continueRepair: boolean;
  /** What the house had before the request, to be kept with the request's follow-ups. */
  baseline: BaselineFinding[];
  /** The findings the request introduced (what a follow-up is told). */
  issues: Issue[];
}

export function gateVerdict(input: GateInput): GateVerdict {
  const baseline = baselineOf(input.validate(input.before));
  if (!needsCompletionCheck(input.changed, input.wholeHouse)) return { checked: false, introduced: 0, blocking: 0, blockingIds: [], note: null, continueRepair: false, baseline, issues: [] };
  const issues = input.validate(input.after);
  const introduced = introducedFindings(issues, baseline);
  const blocking = introduced.filter(isIssueBlocking);
  return {
    checked: true,
    introduced: introduced.length,
    blocking: blocking.length,
    blockingIds: blocking.map((issue) => issue.id),
    note: designCompletionNote(input.after, input.wholeHouse ? issues : introduced, { wholeHouse: input.wholeHouse }),
    continueRepair: input.changed && shouldContinueRepair(introduced, input.count, true, input.wholeHouse ? undefined : input.previousBlocking),
    baseline,
    issues: introduced,
  };
}
