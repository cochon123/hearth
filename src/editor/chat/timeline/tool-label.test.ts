import { describe, expect, it } from "vitest";
import { HEARTH_TOOLS } from "@/agent/tools/registry";
import { forbiddenCopy } from "@/agent/tools/mutate";
import { mergeToolCallItems, resolveToolCallStatus, toolRowLabel, toToolRow } from "./tool-label";

describe("resolveToolCallStatus", () => {
  it("keeps in-progress rows running until a result arrives", () => {
    expect(resolveToolCallStatus("running")).toBe("running");
  });

  it("treats a finished call with ok:false as failed even if status says done", () => {
    expect(resolveToolCallStatus("done", { ok: false, text: "That item is not on the plan." })).toBe("failed");
  });

  it("keeps protocol failures failed", () => {
    expect(resolveToolCallStatus("failed", { ok: true, text: "Opened kitchen" })).toBe("failed");
  });

  it("marks successful results done", () => {
    expect(resolveToolCallStatus("done", { ok: true, text: "Opened kitchen" })).toBe("done");
  });
});

describe("toToolRow", () => {
  it("labels a missing house item as failed, not done", () => {
    const row = toToolRow({
      id: "tool_1",
      callId: "call_1",
      tool: "house_get_element",
      args: { id: "room_upper_west" },
      status: "done",
      result: { ok: false, text: "That item is not on the plan." },
    });
    expect(row.status).toBe("failed");
    expect(row.label).toBe("Couldn't find that item");
  });

  it("keeps a successful lookup done", () => {
    const row = toToolRow({
      id: "tool_1",
      callId: "call_1",
      tool: "house_get_element",
      args: { id: "room_kitchen" },
      status: "done",
      result: { ok: true, text: "Kitchen" },
    });
    expect(row.status).toBe("done");
    expect(row.label).toBe("Opened Kitchen");
  });
});

describe("mergeToolCallItems", () => {
  it("keeps the local result when a later completed item drops it", () => {
    const local = {
      type: "toolCall" as const,
      id: "tool_1",
      callId: "call_1",
      tool: "house_get_element",
      args: { id: "room_upper_west" },
      status: "failed" as const,
      result: { ok: false, text: "That item is not on the plan." },
      startedAtMs: 1,
      completedAtMs: 2,
    };
    const fromHost = {
      type: "toolCall" as const,
      id: "tool_1",
      callId: "call_1",
      tool: "house_get_element",
      args: { id: "room_upper_west" },
      status: "done" as const,
      startedAtMs: 3,
      completedAtMs: 4,
    };
    const merged = mergeToolCallItems(local, fromHost);
    expect(merged.result).toEqual({ ok: false, text: "That item is not on the plan." });
    expect(merged.status).toBe("failed");
  });
});

describe("every step's chat label", () => {
  const partnerFailure = "Invalid input: expected string, received undefined";
  const soundsFailed = /\b(could not|couldn't|cannot|can't|failed|unable)\b/i;

  it.each(HEARTH_TOOLS.map((tool) => tool.name))("%s speaks to the person, not the design partner", (name) => {
    const running = toolRowLabel(name, {}, undefined);
    expect(running).not.toMatch(soundsFailed);
    expect(forbiddenCopy(running)).toBe(false);
    const failed = toolRowLabel(name, {}, { ok: false, text: partnerFailure });
    expect(failed.length).toBeGreaterThan(0);
    expect(failed).not.toContain("Invalid input");
    expect(forbiddenCopy(failed)).toBe(false);
  });

  it("names a failed step by what it was doing", () => {
    const row = toToolRow({
      id: "tool_room",
      callId: "call_room",
      tool: "architecture_add_room",
      args: { name: "Living room", roomType: "living" },
      status: "done",
      result: { ok: false, text: partnerFailure },
    });
    expect(row).toMatchObject({ status: "failed", label: "Add room · Living room" });
  });
});
