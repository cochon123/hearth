import { describe, expect, it } from "vitest";
import {
  hydrateMentionParts,
  mentionChipLabel,
  mentionKindFromIds,
  mentionToneFromIds,
} from "./mention-chip";

describe("mentionChipLabel", () => {
  it("drops the at-sign, count of one, selected, and raw ids", () => {
    expect(mentionChipLabel("@1 Device selected (eldev_3556c9758e)")).toBe("Device");
    expect(mentionChipLabel("1 Device selected")).toBe("Device");
    expect(mentionChipLabel("Kitchen")).toBe("Kitchen");
    expect(mentionChipLabel("2 walls selected")).toBe("2 walls");
  });
});

describe("mentionKindFromIds", () => {
  it("reads rooms, levels, and multi-picks", () => {
    expect(mentionKindFromIds(["room_k1"])).toBe("room");
    expect(mentionKindFromIds(["lvl_ground"])).toBe("level");
    expect(mentionKindFromIds(["eldev_a", "eldev_b"])).toBe("selection");
    expect(mentionKindFromIds(["eldev_a"])).toBe("element");
  });
});

describe("mentionToneFromIds", () => {
  it("follows the house system of the first id", () => {
    expect(mentionToneFromIds(["eldev_3556c9758e"], "element")).toBe("electrical");
    expect(mentionToneFromIds(["pfix_1"], "element")).toBe("plumbing");
    expect(mentionToneFromIds(["room_k1"], "room")).toBe("room");
  });
});

describe("hydrateMentionParts", () => {
  it("turns flattened partner text into mention chips", () => {
    expect(
      hydrateMentionParts([
        {
          type: "text",
          text: "@1 Device selected (eldev_3556c9758e)\nwhat it exactly the purpose of this ?",
        },
      ]),
    ).toEqual([
      {
        type: "mention",
        kind: "selection",
        ids: ["eldev_3556c9758e"],
        label: "Device",
      },
      { type: "text", text: "\nwhat it exactly the purpose of this ?" },
    ]);
  });

  it("keeps structured mentions and splits surrounding text", () => {
    expect(
      hydrateMentionParts([
        { type: "text", text: "Open " },
        { type: "mention", kind: "room", ids: ["room_k1"], label: "Kitchen" },
        { type: "text", text: " and @Ground (lvl_abc123)" },
      ]),
    ).toEqual([
      { type: "text", text: "Open " },
      { type: "mention", kind: "room", ids: ["room_k1"], label: "Kitchen" },
      { type: "text", text: " and " },
      { type: "mention", kind: "level", ids: ["lvl_abc123"], label: "Ground" },
    ]);
  });
});
