// @vitest-environment jsdom

import "@/editor/studio-ready.fixtures";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentClient } from "@/agent/client/agent-client";
import type { UseAgentResult } from "@/agent/client/use-agent";
import { useThreadChrome } from "@/agent/client/use-thread";
import { createEmptyHouse } from "@/core/samples/empty";
import { setHouseLink } from "@/editor/house-link";
import { memoryHouseLink } from "@/editor/house-link-memory";
import { HouseService } from "@/service/house-service";
import { MemoryStorage } from "@/service/storage";
import { TurnRunner } from "@/service/turns";
import { houseSync, useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";

afterEach(() => cleanup());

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
  vi.spyOn(client, "sendWhenReady").mockResolvedValue(true);
  return {
    client,
    settings: { rehearsal: false },
  } as unknown as UseAgentResult;
}

function openHouse(id: string): void {
  useEditorStore.getState().loadModel({ ...createEmptyHouse(), id });
}

describe("conversation ownership after reopening", () => {
  it("ties a new turn to the house that finished loading after the conversation opened", async () => {
    houseSync.reset();
    setHouseLink(memoryHouseLink(new HouseService({ storage: new MemoryStorage(), host: "desktop", turns: (host) => new TurnRunner(host) })));
    // Reopening the studio restores the house stamp before the house itself loads.
    useExperienceStore.setState({ project: { name: "Stone house", path: null, kind: "library", houseId: "house_stone" } } as never);
    openHouse("house_placeholder");
    const agent = fakeAgent();
    const { result, rerender } = renderHook(() => useThreadChrome(agent));

    act(() => openHouse("house_stone"));
    rerender();
    expect(houseSync.isTracked("house_stone")).toBe(false);

    let turnId = "";
    await act(async () => {
      turnId = await result.current.send([{ type: "text", text: "Add a porch" }]);
    });
    const turns = Object.values(useEditorStore.getState().agentTurns).filter((turn) => turn.label === "Add a porch");
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ open: true, modelId: "house_stone" });
    expect(turns[0]!.turnId).toBe(turnId);
    expect(houseSync.isTracked("house_stone")).toBe(true);
  });
});
