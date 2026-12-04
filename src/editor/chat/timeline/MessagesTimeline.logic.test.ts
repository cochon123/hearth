import { describe, expect, it } from "vitest";
import type { TurnId } from "@/agent/contracts";
import { DOUBLE_CHECKING, WORKING_ON_IT } from "./copy";
import {
  bedroomTurnEvents,
  liveRepeatedLooksEvents,
  liveThinkingEvents,
  liveWorkingEvents,
} from "./fixtures";
import { projectThread } from "./project";
import type { TimelineRow } from "./types";
import {
  expandFoldedWork,
  latestRowTurnId,
  mergeTurnMeta,
  scrollFollowStep,
  shouldCollapseUserMessage,
  simplifyRows,
  timelineIsLive,
  resolveTimelineIsAtEnd,
  resolveWorkGroupScrollIndex,
  shouldFollowWorkGroupAppend,
  TIMELINE_FOLLOW_REARM_THRESHOLD_PX,
} from "./MessagesTimeline.logic";

describe("resolveTimelineIsAtEnd", () => {
  it("re-arms follow within a small pixel band", () => {
    expect(
      resolveTimelineIsAtEnd({
        contentLength: 1000,
        scroll: 960,
        scrollLength: 40,
      }),
    ).toBe(true);
    expect(
      resolveTimelineIsAtEnd({
        contentLength: 1000,
        scroll: 900,
        scrollLength: 40,
      }),
    ).toBe(false);
    expect(TIMELINE_FOLLOW_REARM_THRESHOLD_PX).toBeGreaterThan(0);
  });
});

describe("work-group follow helpers", () => {
  it("only follows newly appended rows near the end", () => {
    const previous = [{ id: "a" }, { id: "b" }];
    const next = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(shouldFollowWorkGroupAppend(previous, next, 0)).toBe(true);
    expect(shouldFollowWorkGroupAppend(previous, next, 4)).toBe(false);
  });

  it("restores a work-group scroll index from an anchor", () => {
    expect(resolveWorkGroupScrollIndex([{ id: "a" }, { id: "b" }], { entryId: "b", offset: 12 })).toEqual({
      index: 1,
      viewOffset: -12,
    });
  });
});

describe("scrollFollowStep", () => {
  it("never turns follow off from a scroll event alone", () => {
    // Streamed growth lands the viewport away from the end for a frame.
    expect(scrollFollowStep(true, false)).toBe("keep");
    expect(scrollFollowStep(true, true)).toBe("keep");
  });

  it("re-arms follow once the person is back at the end", () => {
    expect(scrollFollowStep(false, true)).toBe("rearm");
  });

  it("offers the way back while the person reads history", () => {
    expect(scrollFollowStep(false, false)).toBe("show-jump");
    expect(scrollFollowStep(false, undefined)).toBe("keep");
  });
});

describe("expandFoldedWork", () => {
  const settled = projectThread(bedroomTurnEvents()).rows;
  const fold = settled.find((row) => row.kind === "worked-summary")!;

  it("mounts nothing of a closed fold", () => {
    expect(expandFoldedWork(settled, new Set())).toBe(settled);
  });

  it("lists an opened fold's steps right under its header, marked as folded", () => {
    const open = expandFoldedWork(settled, new Set([fold.id]));
    const header = open.findIndex((row) => row.id === fold.id);
    const inner = fold.kind === "worked-summary" ? fold.foldedRows : [];
    expect(inner.length).toBeGreaterThan(0);
    expect(open.slice(header + 1, header + 1 + inner.length).map((row) => row.id)).toEqual(
      inner.map((row) => row.id),
    );
    expect(open.slice(header + 1, header + 1 + inner.length).every((row) => row.foldedIn === fold.id)).toBe(true);
  });

  it("keeps folded rows stable between frames so memoized rows skip work", () => {
    const first = expandFoldedWork(settled, new Set([fold.id]));
    const second = expandFoldedWork(settled, new Set([fold.id]));
    expect(second.every((row, index) => row === first[index])).toBe(true);
  });
});

describe("mergeTurnMeta", () => {
  const settled = projectThread(bedroomTurnEvents()).rows;
  const summary = (rows: readonly TimelineRow[]) => rows.find((row) => row.kind === "worked-summary");
  const footer = (rows: readonly TimelineRow[]) => rows.find((row) => row.kind === "turn-footer");

  it("says what the turn did to the plan on its Worked-for header, and only there", () => {
    const original = footer(settled);
    expect(original && original.kind === "turn-footer" && original.announceChanges).toBe(true);
    const merged = mergeTurnMeta(settled);
    const head = summary(merged);
    const count = original && original.kind === "turn-footer" ? original.changeCount : -1;
    expect(head && head.kind === "worked-summary" ? head.changes : undefined).toBe(count);
    const tail = footer(merged);
    expect(tail && tail.kind === "turn-footer" ? tail.announceChanges : true).toBe(false);
    // what belongs to the message stays on the footer
    expect(tail && tail.kind === "turn-footer" ? tail.copyText : "").toBe(original && original.kind === "turn-footer" ? original.copyText : "x");
  });

  it("leaves a turn without shown work as it is", () => {
    const bare = settled.filter((row) => row.kind !== "worked-summary");
    expect(mergeTurnMeta(bare)).toBe(bare);
  });

  it("keeps the same row objects from one pass to the next", () => {
    const first = mergeTurnMeta(settled);
    const second = mergeTurnMeta(settled);
    expect(second.every((row, index) => row === first[index])).toBe(true);
  });
});

describe("simplifyRows", () => {
  it("collapses a running turn's work into one plain progress line", () => {
    const rows = simplifyRows(projectThread(liveRepeatedLooksEvents()).rows);
    const kinds = rows.map((row) => row.kind);
    expect(kinds).toContain("user");
    expect(kinds.filter((kind) => kind === "progress")).toHaveLength(1);
    expect(kinds).not.toContain("work-group");
    expect(kinds).not.toContain("tool-live");
    expect(kinds).not.toContain("working");
    expect(kinds).not.toContain("thinking");
  });

  it("says what is happening in plain words", () => {
    const thinking = simplifyRows(projectThread(liveThinkingEvents()).rows).find((row) => row.kind === "progress");
    expect(thinking && thinking.kind === "progress" ? thinking.label : "").toBe(WORKING_ON_IT);
    const working = simplifyRows(projectThread(liveWorkingEvents()).rows).find((row) => row.kind === "progress");
    expect(working && working.kind === "progress" ? working.label : "").not.toMatch(/architecture_|_/);
  });

  it("shows only the conversation and what changed once a turn is done", () => {
    const rows = simplifyRows(projectThread(bedroomTurnEvents()).rows);
    expect(rows.map((row) => row.kind)).not.toContain("worked-summary");
    expect(rows.map((row) => row.kind)).toContain("turn-footer");
    expect(rows.some((row) => row.kind === "assistant")).toBe(true);
  });

  it("hides Hearth's own plan check", () => {
    const rows: TimelineRow[] = [
      { kind: "plan-check", id: "plan-check:1", turnId: "tu_1" as TurnId, text: "3 doors too narrow" },
      { kind: "working", id: "working:tu_2", turnId: "tu_2" as TurnId, startedAtMs: 0, followUp: true },
      { kind: "thinking", id: "live", turnId: "tu_2" as TurnId, label: "Thinking" },
    ];
    const simple = simplifyRows(rows);
    expect(simple).toHaveLength(1);
    expect(simple[0]).toMatchObject({ kind: "progress", label: DOUBLE_CHECKING });
  });
});

describe("turn and live helpers", () => {
  it("names the turn the newest row belongs to", () => {
    const rows = projectThread(bedroomTurnEvents()).rows;
    expect(latestRowTurnId(rows)).toBe("tu_bedroom");
    expect(latestRowTurnId([])).toBeUndefined();
  });

  it("knows when the AI is still at work", () => {
    expect(timelineIsLive(projectThread(liveWorkingEvents()).rows)).toBe(true);
    expect(timelineIsLive(projectThread(bedroomTurnEvents()).rows)).toBe(false);
  });
});

describe("shouldCollapseUserMessage", () => {
  it("clips long or many-line messages only", () => {
    expect(shouldCollapseUserMessage("Add a bedroom")).toBe(false);
    expect(shouldCollapseUserMessage("x".repeat(601))).toBe(true);
    expect(shouldCollapseUserMessage(Array.from({ length: 9 }, (_, i) => `line ${i}`).join("\n"))).toBe(true);
    expect(shouldCollapseUserMessage("   ")).toBe(false);
  });
});
