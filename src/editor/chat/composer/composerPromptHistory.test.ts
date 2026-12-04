import { describe, expect, it } from "vitest";
import { stepComposerPromptHistory } from "./composerPromptHistory";

const entries = [
  { id: "a", prompt: "Add a porch" },
  { id: "b", prompt: "Widen the kitchen" },
];

describe("composer prompt history", () => {
  it("starts from empty with ArrowUp", () => {
    const step = stepComposerPromptHistory({
      direction: "backward",
      entries,
      position: null,
      currentPrompt: "",
    });
    expect(step).toEqual({
      position: { entryId: "b", recalled: "Widen the kitchen" },
      prompt: "Widen the kitchen",
    });
  });

  it("does not steal ArrowUp when the composer has text", () => {
    expect(
      stepComposerPromptHistory({
        direction: "backward",
        entries,
        position: null,
        currentPrompt: "draft",
      }),
    ).toBeNull();
  });

  it("walks back and then forward to empty", () => {
    const first = stepComposerPromptHistory({
      direction: "backward",
      entries,
      position: null,
      currentPrompt: "",
    })!;
    const second = stepComposerPromptHistory({
      direction: "backward",
      entries,
      position: first.position,
      currentPrompt: first.prompt,
    })!;
    expect(second.prompt).toBe("Add a porch");
    const forward = stepComposerPromptHistory({
      direction: "forward",
      entries,
      position: second.position,
      currentPrompt: second.prompt,
    })!;
    expect(forward.prompt).toBe("Widen the kitchen");
    const end = stepComposerPromptHistory({
      direction: "forward",
      entries,
      position: forward.position,
      currentPrompt: forward.prompt,
    })!;
    expect(end).toEqual({ position: null, prompt: "" });
  });
});
