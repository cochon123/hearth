import { describe, expect, it } from "vitest";
import type { UserInputPart } from "@/agent/contracts";
import { createEmptyHouse } from "@/core/samples/empty";
import { EMPTY_LOT_PROMPTS, startsWholeHouse } from "@/editor/ai/suggestions";
import { designCompletionNote, needsCompletionCheck, wholeHouseBrief } from "@/service/completion-rules";
import { isWholeHouseTurnInput, markWholeHouseInput } from "./use-agent";

describe("whole-house intent through the send path", () => {
  it("carries every shipped empty-lot starter into the whole-house check", () => {
    const lot = createEmptyHouse();
    for (const prompt of EMPTY_LOT_PROMPTS) {
      // What the chat does as a starter is picked.
      const parts: UserInputPart[] = [{ type: "text", text: prompt }];
      if (startsWholeHouse(lot, prompt)) markWholeHouseInput(parts);
      expect(isWholeHouseTurnInput(parts)).toBe(true);
      // What the studio does when that turn finishes without drawing anything.
      expect(needsCompletionCheck(false, isWholeHouseTurnInput(parts))).toBe(true);
      expect(designCompletionNote(lot, [], { wholeHouse: isWholeHouseTurnInput(parts) })).not.toBeNull();
      expect(designCompletionNote(lot, [], { wholeHouse: false })).toBeNull();
    }
  });

  it("marks only the message it was given", () => {
    const marked: UserInputPart[] = [{ type: "text", text: EMPTY_LOT_PROMPTS[0] }];
    markWholeHouseInput(marked);
    const later: UserInputPart[] = [{ type: "text", text: EMPTY_LOT_PROMPTS[0] }];
    expect(isWholeHouseTurnInput(later)).toBe(wholeHouseBrief(later));
  });
});
