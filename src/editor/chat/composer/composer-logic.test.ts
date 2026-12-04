import { describe, expect, it } from "vitest";
import {
  detectComposerTrigger,
  replaceTextRange,
  serializeComposerDocClean,
  composerHasSendableContent,
  wrapExpandedImageIndex,
} from "./composer-logic";

describe("detectComposerTrigger", () => {
  it("detects @mentions", () => {
    expect(detectComposerTrigger("Look at @kit", 12)).toEqual({
      kind: "mention",
      query: "kit",
      rangeStart: 8,
      rangeEnd: 12,
    });
  });

  it("detects slash commands at line start", () => {
    expect(detectComposerTrigger("/mod", 4)).toEqual({
      kind: "slash",
      query: "mod",
      rangeStart: 0,
      rangeEnd: 4,
    });
  });

  it("ignores slash in the middle of a line", () => {
    expect(detectComposerTrigger("see /issues", 11)).toBeNull();
  });
});

describe("mention serialization", () => {
  it("turns decorator nodes into mention parts", () => {
    const parts = serializeComposerDocClean([
      { type: "text", text: "Make " },
      { type: "mention", kind: "room", ids: ["room_k1"], label: "Kitchen" },
      { type: "text", text: " larger" },
    ]);
    expect(parts).toEqual([
      { type: "text", text: "Make " },
      { type: "mention", kind: "room", ids: ["room_k1"], label: "Kitchen" },
      { type: "text", text: " larger" },
    ]);
  });

  it("prepends a selection mention when the chip is active", () => {
    const parts = serializeComposerDocClean(
      [{ type: "text", text: "Move these" }],
      [],
      { ids: ["w1", "w2"], label: "2 walls selected" },
    );
    expect(parts[0]).toEqual({
      type: "mention",
      kind: "selection",
      ids: ["w1", "w2"],
      label: "2 walls selected",
    });
    expect(parts[1]).toEqual({ type: "text", text: "Move these" });
  });

  it("appends image parts", () => {
    const image = {
      type: "image" as const,
      dataUrl: "data:image/png;base64,abc",
      name: "plan.png",
      mime: "image/png" as const,
      bytes: 12,
    };
    const parts = serializeComposerDocClean([{ type: "text", text: "  " }], [image]);
    expect(parts).toEqual([image]);
  });

  it("places pictures with chips inside the words and the rest after them", () => {
    const picture = (id: string) => ({
      id,
      type: "image" as const,
      dataUrl: `data:image/png;base64,${id}`,
      name: `${id}.png`,
      mime: "image/png" as const,
      bytes: 12,
    });
    const parts = serializeComposerDocClean(
      [
        { type: "text", text: "Remove this " },
        { type: "image", id: "b", name: "b.png", bytes: 12 },
        { type: "text", text: " and this " },
        { type: "image", id: "b", name: "b.png", bytes: 12 },
        { type: "image", id: "gone", name: "gone.png", bytes: 12 },
      ],
      [picture("a"), picture("b")],
    );
    expect(parts.map((part) => (part.type === "image" ? `${part.name}:${part.inline ?? false}` : part.type))).toEqual([
      "text",
      "b.png:true",
      "text",
      "a.png:false",
    ]);
    expect(parts.some((part) => "id" in part)).toBe(false);
  });

  it("keeps spaces and line breaks between picture chips", () => {
    const images = ["a", "b"].map((id) => ({
      type: "image" as const, id, name: `${id}.png`, mime: "image/png" as const,
      bytes: 3, dataUrl: "data:image/png;base64,QUJD",
    }));
    const parts = serializeComposerDocClean([
      { type: "image", id: "a", name: "a.png", bytes: 3 },
      { type: "text", text: " \n\n " },
      { type: "image", id: "b", name: "b.png", bytes: 3 },
    ], images);
    expect(parts[1]).toEqual({ type: "text", text: " \n\n " });
  });
});

describe("replaceTextRange", () => {
  it("replaces the trigger token", () => {
    expect(replaceTextRange("Look at @kit", 8, 12, "@Kitchen ")).toEqual({
      text: "Look at @Kitchen ",
      cursor: 17,
    });
  });
});

describe("composerHasSendableContent", () => {
  it("requires text, a mention, or an image", () => {
    expect(composerHasSendableContent({ text: "  " })).toBe(false);
    expect(composerHasSendableContent({ text: "hi" })).toBe(true);
    expect(composerHasSendableContent({ text: "", imageCount: 1 })).toBe(true);
    expect(composerHasSendableContent({ text: "", mentionCount: 1 })).toBe(true);
  });
});

describe("wrapExpandedImageIndex", () => {
  it("wraps the zoomed index", () => {
    expect(wrapExpandedImageIndex(0, 3)).toBe(0);
    expect(wrapExpandedImageIndex(3, 3)).toBe(0);
    expect(wrapExpandedImageIndex(-1, 3)).toBe(2);
  });
});
