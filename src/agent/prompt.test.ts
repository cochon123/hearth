import "@/editor/studio-ready.fixtures";
import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { isRoom, isWall } from "@/core/model/guards";
import {
  HOUSE_CONTEXT_LEAD,
  buildDeveloperInstructions,
  buildHouseContext,
  facingWords,
  visibleUserParts,
  withoutHouseContext,
  wrapHouseContext,
} from "./prompt";

describe("house context wrapping", () => {
  it("prefixes the snapshot and is idempotent", () => {
    const wrapped = wrapHouseContext('{"house":{"id":"h1"}}');
    expect(wrapped.startsWith(HOUSE_CONTEXT_LEAD)).toBe(true);
    expect(wrapHouseContext(wrapped)).toBe(wrapped);
  });

  it("buildHouseContext wraps the compact house snapshot", () => {
    const house = buildSampleHouse();
    const text = buildHouseContext(house, {});
    expect(text.startsWith(HOUSE_CONTEXT_LEAD)).toBe(true);
    expect(text).toContain('{"house":');
    expect(text).toContain("finishSchedule");
    expect(text).not.toContain('"walkthrough"');
  });

  it("adds a short walkthrough section only while exploring", () => {
    const house = buildSampleHouse();
    const kitchen = Object.values(house.elements).find((el) => isRoom(el) && /kitchen/i.test(el.name ?? ""));
    const wall = Object.values(house.elements).find((el) => isWall(el));
    expect(kitchen).toBeTruthy();
    expect(wall).toBeTruthy();
    const text = buildHouseContext(house, {
      walkthrough: {
        pose: {
          position: [3.2, 1.6, 4.1],
          yaw: 0,
          pitch: 0,
          levelId: house.levels[0]!.id,
          roomId: kitchen!.id,
        },
        lookingAt: { elementId: wall!.id, surface: "left", point: [0, 0, 0], distanceM: 1 },
        picked: null,
        xrayOn: false,
        panels: [{ id: "panel-1", title: "Colour" }],
        annotationCount: 2,
      },
    });
    expect(text).toContain("Walkthrough");
    expect(text).toContain("facing north");
    expect(text).toContain("3200 mm");
    expect(text).toContain("4100 mm");
    expect(text).toContain("Open panels: Colour (panel-1)");
    expect(text).toContain("Notes in the view: 2");
    const snapshot = text.slice(text.indexOf("{"));
    const walkthrough = (JSON.parse(snapshot) as { walkthrough: string }).walkthrough;
    expect(walkthrough.split("\n").length).toBeLessThanOrEqual(25);
    expect(withoutHouseContext(text)).toBe("");
  });

  it("names the facing direction from yaw and true north", () => {
    expect(facingWords(0, 0)).toBe("north");
    expect(facingWords(0, 90)).toBe("west");
  });

  it("strips a snapshot glued to a real prompt", () => {
    const dump = '{"house":{"id":"h1","name":"My house"}}';
    expect(withoutHouseContext(`${HOUSE_CONTEXT_LEAD}\n${dump}\nWiden the kitchen`)).toBe(
      "Widen the kitchen",
    );
    expect(withoutHouseContext(`${dump}Widen the kitchen`)).toBe("Widen the kitchen");
  });

  it("hides snapshot parts from the chat bubble", () => {
    const parts = visibleUserParts([
      { type: "text", text: `${HOUSE_CONTEXT_LEAD}\n{"house":{"id":"h1"}}` },
      { type: "text", text: "Add a bedroom" },
    ]);
    expect(parts).toEqual([{ type: "text", text: "Add a bedroom" }]);
    expect(visibleUserParts([{ type: "text", text: '{"house":{"id":"h1"}}' }])).toEqual([]);
  });

  it("hides a follow-up pass's re-sent reference pictures with its snapshot", () => {
    const picture = { type: "image" as const, dataUrl: "data:image/png;base64,AAAA", name: "image", mime: "image/png" as const, bytes: 3 };
    const repair = `${HOUSE_CONTEXT_LEAD}\n{"house":{"id":"h1"},"internalRepair":{"programAudit":true}}`;
    expect(visibleUserParts([{ type: "text", text: repair }, picture])).toEqual([]);
    // An ordinary turn's snapshot with a picture is the person sending only a picture.
    expect(visibleUserParts([{ type: "text", text: `${HOUSE_CONTEXT_LEAD}\n{"house":{"id":"h1"}}` }, picture])).toEqual([picture]);
    // The person's own picture, sent with or without words, stays.
    expect(visibleUserParts([picture])).toEqual([picture]);
    expect(visibleUserParts([{ type: "text", text: "Like this" }, picture])).toEqual([{ type: "text", text: "Like this" }, picture]);
  });
});

describe("architecture agent instructions", () => {
  it("requires contextual design work and a repair-and-recheck validation loop", () => {
    const live = buildDeveloperInstructions();
    expect(live).toContain("responds to this specific brief and site context");
    expect(live).toContain("Do not fall back to the same room arrangement");
    expect(live).toContain("create the elements needed to make the design work");
    expect(live).toContain("call house_validate");
    expect(live).toContain("Address blocking errors first");
    expect(live).toContain("Revalidate after any repair or manual fix");
    expect(live).toContain("completeness-checklist");
    expect(live).toContain("When editor_review_plan is available");
    expect(buildDeveloperInstructions({ visualReview: false })).not.toContain("editor_review_plan");
  });

  it("tells the partner to follow the house's building rules and location", () => {
    const text = buildDeveloperInstructions();
    expect(text).toContain("which building rules apply");
    expect(text).toContain("call house_update_settings (it loads on demand) with its location");
    expect(text).toContain("finishes_set");
    expect(text).toContain("explore-finishes");
    expect(text).not.toContain("previewed until the person accepts");
  });
});
