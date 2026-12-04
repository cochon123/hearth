import { describe, expect, it } from "vitest";
import {
  buildTitlePrompt,
  parseGeneratedTitle,
  textFromParts,
  titleFromCollectedTexts,
} from "./thread-title";

describe("thread title helpers", () => {
  it("prefers structured JSON titles", () => {
    expect(parseGeneratedTitle('{"title":"Add a south porch"}')).toBe("Add a south porch");
  });

  it("strips quotes and trailing punctuation", () => {
    expect(parseGeneratedTitle('"Widen the kitchen."')).toBe("Widen the kitchen");
  });

  it("uses the latest collected message", () => {
    expect(titleFromCollectedTexts(['{"title":"First"}', '{"title":"Add a bedroom"}'])).toBe(
      "Add a bedroom",
    );
  });

  it("builds a prompt from the person's message", () => {
    const prompt = buildTitlePrompt("Put a bedroom next to the kitchen");
    expect(prompt).toContain("Put a bedroom next to the kitchen");
    expect(prompt).toContain("Person's message:");
  });

  it("reads text parts and notes photos", () => {
    expect(
      textFromParts([
        { type: "text", text: "  Move the stair  " },
        { type: "image", dataUrl: "data:image/png;base64,xx", name: "snap", mime: "image/png", bytes: 12 },
      ]),
    ).toBe("Move the stair\nThe person attached a photo.");
  });
});

describe("a title from the person's own first words", () => {
  it("takes up to six words, at most 40 characters, with a capital, and no trailing punctuation", async () => {
    const { titleFromFirstWords } = await import("./thread-title");
    expect(titleFromFirstWords("make the kitchen bigger and move the sink under the window")).toBe("Make the kitchen bigger and move");
    expect(titleFromFirstWords("Add a porch.")).toBe("Add a porch");
    expect(titleFromFirstWords("  \n  ")).toBeNull();
    expect(titleFromFirstWords("")).toBeNull();
    expect(titleFromFirstWords("extraordinarily-long-words-that-would-not-fit-in-forty-characters-at-all")!.length).toBeLessThanOrEqual(40);
    expect(titleFromFirstWords("`code` **bold** (aside) [link]")).toBe("Code bold aside link");
  });
});
