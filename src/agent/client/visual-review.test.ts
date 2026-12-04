// @vitest-environment jsdom

import "@/editor/studio-ready.fixtures";
import { describe, expect, it, vi } from "vitest";
import type { AgentCommand, AgentEvent } from "@/agent/contracts";
import { buildSampleHouse } from "@/systems/sample";

const pictures = vi.hoisted(() => ({ list: [] as { label: string; image: string }[] }));
vi.mock("@/editor/capture/review-pictures", () => ({
  renderPlanLayerPictures: async () => pictures.list,
}));

import type { AgentClient } from "./agent-client";
import { reviewPlanLayer } from "./visual-review";

function fakeClient(reply: (command: Extract<AgentCommand, { type: "visual.review" }>) => AgentEvent | null) {
  const listeners = new Set<(event: AgentEvent) => void>();
  const sent: AgentCommand[] = [];
  const client = {
    onEvent(listener: (event: AgentEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send(command: AgentCommand) {
      sent.push(command);
      if (command.type !== "visual.review") return true;
      const event = reply(command);
      if (event) queueMicrotask(() => listeners.forEach((listener) => listener(event)));
      return true;
    },
  } as unknown as AgentClient;
  return { client, sent, listeners };
}

describe("independent plan review tool", () => {
  it("sends only the pictures and names each concern by its storey and layer", async () => {
    pictures.list = [
      { label: "Ground · Architecture", image: "data:image/jpeg;base64,AA==" },
      { label: "Upper · Architecture", image: "data:image/jpeg;base64,BB==" },
    ];
    const { client, sent, listeners } = fakeClient((command) => ({
      type: "visual.review.completed",
      requestId: command.requestId,
      problems: [{ imageIndex: 1, problem: "The bedroom has no door." }],
    }));
    const result = await reviewPlanLayer(client, buildSampleHouse(), "architecture");
    expect(sent).toEqual([expect.objectContaining({
      type: "visual.review",
      images: ["data:image/jpeg;base64,AA==", "data:image/jpeg;base64,BB=="],
    })]);
    expect(Object.keys(sent[0]!).sort()).toEqual(["images", "requestId", "type"]);
    expect(result).toEqual({
      ok: true,
      text: "The independent review found these visible concerns:\n- Upper · Architecture: The bedroom has no door.",
    });
    expect(listeners.size).toBe(0);
  });

  it("reports a clean review, an empty layer, and a reviewer failure plainly", async () => {
    pictures.list = [{ label: "Ground · Plumbing", image: "data:image/jpeg;base64,AA==" }];
    const clean = fakeClient((command) => ({ type: "visual.review.completed", requestId: command.requestId, problems: [] }));
    expect(await reviewPlanLayer(clean.client, buildSampleHouse(), "plumbing")).toEqual({
      ok: true,
      text: "The independent review found no clear visible problems in this layer.",
    });

    const failed = fakeClient((command) => ({
      type: "visual.review.completed",
      requestId: command.requestId,
      problems: [],
      error: "The visual review did not finish.",
    }));
    expect(await reviewPlanLayer(failed.client, buildSampleHouse(), "plumbing"))
      .toEqual({ ok: false, text: "The visual review did not finish." });

    pictures.list = [];
    const empty = fakeClient(() => null);
    expect(await reviewPlanLayer(empty.client, buildSampleHouse(), "hvac"))
      .toEqual({ ok: false, text: "There is nothing on that layer to review yet." });
    expect(empty.sent).toEqual([]);
  });
});
