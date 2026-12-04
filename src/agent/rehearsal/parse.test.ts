import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { projectThread } from "@/editor/chat/timeline/project";
import { parseRehearsalJsonl, rehearsalPlayTimes, seedRehearsalTurn } from "./parse";

const LUNA = readFileSync(
  path.join(process.cwd(), "src/agent/fixtures/luna-add-bedroom.jsonl"),
  "utf8",
);

describe("seedRehearsalTurn", () => {
  it("adds a thread start and the user's prompt so the timeline is not truncated", () => {
    const seeded = seedRehearsalTurn(parseRehearsalJsonl(LUNA), {
      threadId: "th_live",
      turnId: "tu_live",
      parts: [{ type: "text", text: "Add a bedroom next to the kitchen" }],
    });
    expect(seeded.some((row) => row.event.type === "thread.started")).toBe(true);
    expect(
      seeded.some((row) => row.event.type === "item.started" && row.event.item.type === "userMessage"),
    ).toBe(true);
    const view = projectThread(seeded.map((row) => row.event));
    expect(view.rows[0]?.kind).not.toBe("load-earlier");
    expect(view.rows.some((row) => row.kind === "user")).toBe(true);
  });

  it("prepends thread.started when a recording omitted it", () => {
    const seeded = seedRehearsalTurn(
      parseRehearsalJsonl(
        `{"atMs":40,"event":{"type":"turn.started","threadId":"th_x","turnId":"tu_x","providerTurn":{"provider":"codex","id":"c"},"atMs":40}}`,
      ),
      { threadId: "th_a", turnId: "tu_a" },
    );
    expect(seeded[0]?.event.type).toBe("thread.started");
  });
});

describe("rehearsalPlayTimes", () => {
  it("keeps recorded order and pads activity starts to at least 500ms", () => {
    const events = parseRehearsalJsonl(LUNA);
    const times = rehearsalPlayTimes(events, { speed: 1, minItemStartedGapMs: 500 });
    expect(events.some((row) => row.event.type === "tool.call" && row.event.tool === "editor_focus")).toBe(
      true,
    );
    let lastActivity = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < events.length; i += 1) {
      const event = events[i]!.event;
      if (event.type !== "item.started" && event.type !== "tool.call") continue;
      if (Number.isFinite(lastActivity)) {
        expect(times[i]! - lastActivity).toBeGreaterThanOrEqual(500);
      }
      lastActivity = times[i]!;
    }
    expect(times.at(-1)!).toBeGreaterThanOrEqual(2000);
  });

  it("stays instant when tests pass speed infinity or a zero gap", () => {
    const events = parseRehearsalJsonl(LUNA);
    expect(rehearsalPlayTimes(events, { speed: Number.POSITIVE_INFINITY }).every((t) => t === 0)).toBe(
      true,
    );
    const tight = rehearsalPlayTimes(events, { speed: 1, minItemStartedGapMs: 0 });
    expect(tight.at(-1)!).toBeLessThan(300);
  });
});
