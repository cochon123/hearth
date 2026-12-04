// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "@/agent/contracts";
import { AgentClient } from "@/agent/client/agent-client";
import type { UseAgentResult } from "@/agent/client/use-agent";
import { useThreadChrome, type ThreadChromeResult } from "@/agent/client/use-thread";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import type { HearthDesktopBridge } from "@/desktop/bridge";
import { setPlatformForTest } from "@/platform";
import { createDesktopPlatform } from "@/platform/desktop";

interface SavedThread {
  threadId: string;
  projectId: string;
  projectName: string;
  events: AgentEvent[];
}

/** Saved conversations by house and conversation id: copied houses share ids. */
const saved = new Map<string, SavedThread>();

function save(threadId: string, projectId: string, projectName: string, events: AgentEvent[] = []): void {
  saved.set(`${projectId}/${threadId}`, { threadId, projectId, projectName, events });
}

// The desktop app lists every house's conversations from their saved logs.
beforeEach(() => {
  setPlatformForTest(createDesktopPlatform({
    listRecentThreads: async () =>
      [...saved.values()].map((row) => ({
        threadId: row.threadId,
        updatedAtMs: 1_000 + row.events.length,
        bytes: row.events.length,
        projectId: row.projectId,
        projectPath: `/library/${row.projectId}`,
        projectName: row.projectName,
      })),
    readThreadLog: async (threadId: string, options?: { projectPath?: string }) =>
      (saved.get(`${options?.projectPath?.replace("/library/", "")}/${threadId}`)?.events ?? []).map((event) => ({ event })),
  } as unknown as HearthDesktopBridge));
});
afterEach(() => setPlatformForTest(null));

interface House {
  name: string;
  path: null;
  kind: "library";
  houseId: string;
}

// Each test lists its own houses so the remembered conversation list starts fresh.
function twoHouses(tag: string): [House, House] {
  return [
    { name: "not a square", path: null, kind: "library", houseId: `house_square_${tag}` },
    { name: "Round house", path: null, kind: "library", houseId: `house_round_${tag}` },
  ];
}

function fakeAgent(): UseAgentResult {
  const client = new AgentClient({
    socketFactory: () => ({
      readyState: 1,
      send() {},
      close() {},
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
    }),
    heartbeatMs: 0,
    sleep: async () => undefined,
  });
  return {
    client,
    trackTurnInput: vi.fn(),
    forgetTurnInput: vi.fn(),
    settings: { rehearsal: false },
  } as unknown as UseAgentResult;
}

function openHouse(project: House, recents: House[]): void {
  useExperienceStore.setState({ project, recents } as never);
  useEditorStore.setState((state) => ({ model: { ...state.model, id: project.houseId, name: project.name } }));
}

/** The host reports an event; the desktop app saves it to the owning house's log. */
function hostSays(agent: UseAgentResult, event: AgentEvent, houseId?: string): void {
  if ("threadId" in event && event.threadId) {
    const owner = houseId ?? ("houseId" in event ? event.houseId : undefined);
    const row = owner ? saved.get(`${owner}/${event.threadId}`) : [...saved.values()].find((r) => r.threadId === event.threadId);
    row?.events.push(event);
  }
  agent.client.injectEvent(event);
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function statusOf(result: { current: ThreadChromeResult }, threadId: string, projectId?: string) {
  return result.current.threads.find((thread) => thread.id === threadId && (!projectId || thread.projectId === projectId))?.status;
}

beforeEach(() => {
  saved.clear();
  window.localStorage.clear();
});

afterEach(() => cleanup());

describe("conversation status in the sidebar", () => {
  it("keeps a working conversation working after another house is opened", async () => {
    const houses = twoHouses("switch");
    const [square, round] = houses;
    save("th_square", square.houseId, square.name);
    save("th_round", round.houseId, round.name);
    openHouse(square, houses);
    const agent = fakeAgent();
    const { result, rerender } = renderHook(() => useThreadChrome(agent));
    await settle();
    act(() => result.current.selectThread("th_square", square.houseId));
    await settle();

    act(() => {
      hostSays(agent, { type: "thread.started", threadId: "th_square", providerThread: { provider: "codex", id: "cx_square" }, model: "gpt-5.6-luna", effort: "medium" });
      hostSays(agent, { type: "turn.started", threadId: "th_square", turnId: "tu_square", providerTurn: { provider: "codex", id: "cx_tu" }, atMs: Date.now(), houseId: square.houseId });
    });
    await settle();
    expect(statusOf(result, "th_square")).toBe("running");

    // The person opens another house while the pass keeps going.
    act(() => openHouse(round, houses));
    rerender();
    await settle();
    expect(result.current.threadId).toBe("th_round");
    expect(statusOf(result, "th_square")).toBe("running");
    expect(statusOf(result, "th_round")).toBe("idle");

    // It clears once the pass really ends.
    act(() => {
      hostSays(agent, { type: "turn.completed", threadId: "th_square", turnId: "tu_square", status: "completed", durationMs: 10 });
    });
    await settle();
    expect(statusOf(result, "th_square")).toBe("idle");
  });

  it("shows a pass that fails or is stopped in another house", async () => {
    const houses = twoHouses("ends");
    const [square, round] = houses;
    save("th_fail", square.houseId, square.name);
    save("th_open", round.houseId, round.name);
    openHouse(round, houses);
    const agent = fakeAgent();
    const { result } = renderHook(() => useThreadChrome(agent));
    await settle();
    expect(result.current.threadId).toBe("th_open");

    act(() => {
      hostSays(agent, { type: "turn.started", threadId: "th_fail", turnId: "tu_1", providerTurn: { provider: "codex", id: "cx_1" }, atMs: Date.now(), houseId: square.houseId });
    });
    await settle();
    expect(statusOf(result, "th_fail")).toBe("running");

    act(() => {
      hostSays(agent, { type: "turn.completed", threadId: "th_fail", turnId: "tu_1", status: "interrupted", durationMs: 5 });
    });
    await settle();
    expect(statusOf(result, "th_fail")).toBe("idle");

    act(() => {
      hostSays(agent, { type: "turn.started", threadId: "th_fail", turnId: "tu_2", providerTurn: { provider: "codex", id: "cx_2" }, atMs: Date.now(), houseId: square.houseId });
      hostSays(agent, { type: "turn.completed", threadId: "th_fail", turnId: "tu_2", status: "failed", durationMs: 5, error: { message: "No luck" } });
    });
    await settle();
    expect(statusOf(result, "th_fail")).toBe("error");
  });

  it("after a reload, tells a pass still running from one that was cut off", async () => {
    const houses = twoHouses("reload");
    const [square, round] = houses;
    const started = (threadId: string, turnId: string): AgentEvent => ({
      type: "turn.started", threadId, turnId, providerTurn: { provider: "codex", id: `cx_${turnId}` }, atMs: 1, houseId: square.houseId,
    });
    save("th_still", square.houseId, square.name, [started("th_still", "tu_still")]);
    save("th_cut", square.houseId, square.name, [started("th_cut", "tu_cut")]);
    save("th_open", round.houseId, round.name);
    openHouse(round, houses);
    const agent = fakeAgent();
    const { result } = renderHook(() => useThreadChrome(agent));
    await settle();

    act(() => {
      agent.client.injectEvent({
        type: "host.ready",
        account: { installed: true, authenticated: true, authMethod: "chatgpt" },
        models: [],
        activeTurns: [{ threadId: "th_still", turnId: "tu_still" }],
        version: "test",
      });
    });
    await settle();
    expect(statusOf(result, "th_still")).toBe("running");
    expect(statusOf(result, "th_cut")).toBe("attention");
  });

  it("tells whose pass it is when a copied house shares the conversation's id", async () => {
    const houses = twoHouses("copy");
    const [square, copy] = houses;
    save("th_shared", square.houseId, square.name);
    save("th_shared", copy.houseId, copy.name);
    save("th_other", copy.houseId, copy.name);
    openHouse(square, houses);
    const agent = fakeAgent();
    const { result, rerender } = renderHook(() => useThreadChrome(agent));
    await settle();
    act(() => result.current.selectThread("th_shared", square.houseId));
    await settle();

    act(() => {
      hostSays(agent, { type: "turn.started", threadId: "th_shared", turnId: "tu_shared", providerTurn: { provider: "codex", id: "cx_tu" }, atMs: Date.now(), houseId: square.houseId });
    });
    await settle();
    act(() => openHouse(copy, houses));
    rerender();
    await settle();
    act(() => result.current.selectThread("th_other", copy.houseId));
    await settle();
    expect(statusOf(result, "th_shared", square.houseId)).toBe("running");
    expect(statusOf(result, "th_shared", copy.houseId)).toBe("idle");

    act(() => {
      hostSays(agent, { type: "turn.completed", threadId: "th_shared", turnId: "tu_shared", status: "completed", durationMs: 10 }, square.houseId);
    });
    await settle();
    expect(statusOf(result, "th_shared", square.houseId)).not.toBe("running");
  });
});
