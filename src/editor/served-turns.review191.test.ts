// What the review of #191 found, as the window sees it: items 2, 3 and 6 each failed on 8beec96e.
import "@/editor/studio-ready.fixtures";
import "@/editor/checks";
import "@hearth/checks";
import { beforeEach, describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { HouseService } from "@/service/house-service";
import { inProcessTransport, type Transport } from "@/service/client";
import { SERVICE_PROTOCOL, type ServiceMessage } from "@/service/protocol";
import { MemoryStorage } from "@/service/storage";
import { TurnRunner } from "@/service/turns";
import type { TurnHost } from "@/service/turn-port";
import { ReconnectingLink, setHouseLink } from "./house-link";
import { HouseSync } from "./house-sync";
import { memoryHouseLink } from "./house-link-memory";
import { houseSync, useEditorStore } from "./store";
import { openServedTurn, resetServedTurnsForTests, setScreenRunner } from "./served-turns";

const session = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k), clear: () => session.clear() },
});

const house = { ...buildSampleHouse(), id: "house-191", name: "Start" };
const quiet = new AbortController().signal;
const call = (turnId: string, tool: string, args: unknown, callId = "c") => ({ type: "tool.call" as const, threadId: "th", turnId, callId, itemId: callId, tool, args, houseId: house.id });
const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

let service: HouseService;

async function start() {
  service = new HouseService({ storage: new MemoryStorage(), host: "desktop", saveDelayMs: 0, turns: (host: TurnHost) => new TurnRunner(host) });
  houseSync.reset();
  resetServedTurnsForTests();
  setHouseLink(memoryHouseLink(service));
  useEditorStore.setState({ agentTurns: {}, turnBranches: {}, drawing: false });
  useEditorStore.getState().loadModel(structuredClone(house));
  useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "Before" } } as never);
  await houseSync.flushAll();
  await settle();
}

describe("review of #191", () => {
  beforeEach(async () => {
    session.clear();
    await start();
  });

  it("item 3: the screen is offered to a service reached after a first attempt failed, not only after the house on screen changes", async () => {
    let attempts = 0;
    const link = new ReconnectingLink(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("not up yet");
      return inProcessTransport(service);
    }, 20);
    setHouseLink(link);
    const seen: string[] = [];
    setScreenRunner(async (turn, tool) => {
      seen.push(`${turn}:${tool}`);
      return { ok: true, text: "a picture" };
    });
    await settle();
    // the first connection failed; the offer must still reach the service by the next one that works
    await link.request("hello", {});
    await settle();
    expect(attempts).toBe(2);
    const opener = service.connect(() => undefined);
    expect((await opener.request("turnOpen", { turn: "tu_offer", id: house.id })).ok).toBe(true);
    expect(await service.houseTools.run(call("tu_offer", "editor_capture_plan", {}), quiet)!).toEqual({ ok: true, text: "a picture" });
    expect(seen).toEqual(["tu_offer:editor_capture_plan"]);
    setScreenRunner(null);
  });

  it("item 6: a page and a service that are not the same version tell the person, in words, what to do", async () => {
    const speaking = (protocol: number): (() => Promise<Transport>) => async () => {
      let onMessage: ((m: ServiceMessage) => void) | null = null;
      return {
        send: (message) => {
          if (message.kind === "request") {
            queueMicrotask(() => onMessage?.({ kind: "reply", id: message.id, ok: true, value: { protocol, host: "daemon", capabilities: { turns: false, snapshots: false, copies: true } } }));
          }
        },
        onMessage: (listener) => { onMessage = listener; },
        onClose: () => undefined,
        close: () => undefined,
      };
    };
    const told: string[] = [];
    const watching = (connect: () => Promise<Transport>) => {
      const link = new ReconnectingLink(connect, 20);
      const sync = new HouseSync({ link: () => link, liveOf: () => null, adopt: () => undefined, removed: () => undefined, status: (s) => told.push(typeof s === "string" ? s : s.message) });
      return { link, sync };
    };
    // the service is newer than this page
    const newer = watching(speaking(SERVICE_PROTOCOL + 1));
    await newer.sync.track("house_x", "tip").catch(() => undefined);
    await settle();
    expect(told).toContain("Hearth has been updated. Reload this page to keep going.");
    // the service is older than this page
    const older = watching(speaking(SERVICE_PROTOCOL - 1));
    await older.sync.track("house_y", "tip").catch(() => undefined);
    await settle();
    expect(told).toContain("Hearth on your computer is older than this page. Restart it to keep going.");
    // the same version says nothing
    told.length = 0;
    const same = watching(speaking(SERVICE_PROTOCOL));
    await same.sync.track("house_z", "tip").catch(() => undefined);
    await settle();
    expect(told).toEqual([]);
    expect(SERVICE_PROTOCOL).toBe(5);
  });

  it("item 2: the window that is told to stop an action gets the signal in the executor's hands, and a replaced window is told to stop", async () => {
    expect(await openServedTurn("tu_stop", house.id, "Look")).toBe(true);
    let stopped = false;
    let release: () => void = () => undefined;
    setScreenRunner((_turn, _tool, _args, signal) => new Promise((resolve) => {
      signal.addEventListener("abort", () => { stopped = true; });
      release = () => resolve({ ok: true, text: "very late" });
    }));
    await settle();
    const gaveUp = new AbortController();
    const running = service.houseTools.run(call("tu_stop", "editor_capture_plan", {}), gaveUp.signal)!;
    await settle();
    gaveUp.abort();
    expect(await running).toMatchObject({ ok: false });
    await settle();
    expect(stopped).toBe(true);
    release();
    setScreenRunner(null);
  });

  it("gap: a window that has the house but not the turn builds its copy of the branch before it answers", async () => {
    expect(await openServedTurn("tu_adopt", house.id, "Look")).toBe(true);
    await service.houseTools.run(call("tu_adopt", "house_set_name", { name: "Drawn so far" }), quiet);
    await settle();
    // this window was opened after the turn began: it has the house, and nothing of the turn
    useEditorStore.setState({ turnBranches: {}, agentTurns: {} });
    const seen: Array<string | undefined> = [];
    setScreenRunner(async (turn) => {
      seen.push(useEditorStore.getState().turnBranches[turn]?.turn.branch.model.name);
      return { ok: true, text: "a picture" };
    });
    await settle();
    expect(await service.houseTools.run(call("tu_adopt", "editor_capture_plan", {}, "c2"), quiet)!).toEqual({ ok: true, text: "a picture" });
    expect(seen).toEqual(["Drawn so far"]);
    setScreenRunner(null);
  });
});
