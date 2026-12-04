// A turn of the host, with the house service in the same process: the AI's tools run in the service, on the turn's branch, and no window is asked.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadHouse } from "@hearth/compiler/testing";
import { HearthAgentHost } from "./agent-host";
import { HouseService } from "@/service/house-service";
import { houseText } from "@/service/house-text";
import { MemoryStorage } from "@/service/storage";
import { TurnRunner } from "@/service/turns";
import { HouseClient, inProcessTransport } from "@/service/client";
import type { HouseEvent } from "@/service/protocol";
import type { AgentEvent } from "@/agent/contracts";

const fake = path.join(process.cwd(), "scripts/fake-codex-app-server.mjs");
const settings = { model: "gpt-5.6-luna", effort: "medium" };
const header = { id: "house_a", createdAt: "2026-11-18T09:00:00.000Z" };

describe("the host's turn, with the house service in the same process", () => {
  let host: HearthAgentHost | undefined;
  afterEach(async () => {
    await host?.stop();
  });

  async function run(opts: { open: boolean; screen?: boolean }) {
    const storage = new MemoryStorage();
    const houses = new HouseService({ storage, host: "desktop", turns: (h) => new TurnRunner(h), saveDelayMs: 0 });
    const heard: HouseEvent[] = [];
    const window = houses.connect((event) => heard.push(event));
    const history = loadHouse("slice");
    await window.request("create", { id: "house_a", name: history.head.name, text: houseText(header, history), copy: { id: "house_a", name: "x", elements: {}, levels: [] } as never, origin: "scratch" });
    await window.request("watch", { id: "house_a" });
    const asked: string[] = [];
    if (opts.screen) {
      // a window that can be asked for the screen, as the studio's is
      const screen = new HouseClient(inProcessTransport(houses));
      screen.onAsk(async (ask) => {
        asked.push(ask.tool);
        return { ok: true, text: "the view was moved" };
      });
      await screen.request("screenOffer", { offer: true, on: "house_a" });
    }
    const events: AgentEvent[] = [];
    const ran: string[] = [];
    host = new HearthAgentHost({
      codexBin: fake,
      codexHome: fs.mkdtempSync(path.join(os.tmpdir(), "hearth-svc-turn-")),
      // (what the service was asked to run is recorded: the fake AI ends its turn on a timer, not when its last action is answered, so what the journal holds of the last one depends on the machine)
      houseTools: { ...houses.houseTools, run: (event, signal) => { const running = houses.houseTools.run(event, signal); if (running) ran.push(event.tool); return running; } },
      onEvent: (event) => events.push(event),
    });
    await host.start();
    if (opts.open) await window.request("turnOpen", { turn: "tu_svc", id: "house_a", label: "Add a bedroom" });
    await host.handle({ type: "thread.start", threadId: "th_svc", settings, developerInstructions: "test" });
    await host.handle({ type: "turn.start", threadId: "th_svc", turnId: "tu_svc", input: [{ type: "text", text: "Add a bedroom." }], houseContext: "{}", houseId: "house_a", settings });
    for (let i = 0; i < 100 && !events.some((e) => e.type === "turn.completed" && e.turnId === "tu_svc"); i++) await new Promise((r) => setTimeout(r, 50));
    return { events, heard, houses, window, host: host!, asked, ran };
  }

  it("runs the AI's tools in the service, tells watchers each step, and merges the turn when it completes", async () => {
    const { events, heard, houses, host, window, ran } = await run({ open: true });
    expect(events.find((e) => e.type === "turn.completed")).toMatchObject({ status: "completed" });
    // no window was sent a call to run: the service ran every action, and the one that needs a screen said in words that there is none
    expect(events.filter((e) => e.type === "tool.call")).toEqual([]);
    const calls = events.flatMap((e) => (e.type === "item.completed" && e.item.type === "toolCall" ? [e.item] : []));
    expect(ran).toEqual(expect.arrayContaining(["house_validate", "editor_select"]));
    expect(calls.map((c) => c.tool)).toContain("editor_select");
    expect(calls.find((c) => c.tool === "editor_select")).toMatchObject({ status: "failed", result: { ok: false, text: expect.stringContaining("not open on any screen") } });
    expect(calls.some((c) => c.result?.text === "the window did it")).toBe(false);
    // the turn ended in the service, before the window heard it: it is ready, and waits for a window to merge it (the service never merges by itself)
    expect(houses.turns!.has("tu_svc")).toBe(true);
    expect(heard.some((e) => e.type === "turn.opened" && e.turn === "tu_svc")).toBe(true);
    expect(heard.filter((e) => e.type === "turn.ready")).toEqual([{ type: "turn.ready", id: "house_a", turn: "tu_svc", attended: true }]);
    expect(heard.filter((e) => e.type === "turn.ended")).toEqual([]);
    expect((await window.request("turnMerge", { turn: "tu_svc" })).ok).toBe(true);
    expect(heard.filter((e) => e.type === "turn.ended")).toEqual([{ type: "turn.ended", id: "house_a", turn: "tu_svc", how: "merged", seqs: expect.any(Array) }]);
    // what the host journaled holds each tool's result
    const journal = (await host.readJournal("th_svc")).entries.map((entry) => entry.event);
    expect(journal.some((e) => e.type === "item.completed" && e.item.type === "toolCall" && e.item.tool === "editor_select")).toBe(true);
    expect(journal.some((e) => e.type === "tool.call")).toBe(false);
  }, 20_000);

  it("asks a window that can answer for the action that needs a screen, and gives the AI its answer", async () => {
    const { events, asked, host } = await run({ open: true, screen: true });
    expect(events.find((e) => e.type === "turn.completed")).toMatchObject({ status: "completed" });
    expect(asked).toEqual(["editor_select"]);
    const calls = events.flatMap((e) => (e.type === "item.completed" && e.item.type === "toolCall" ? [e.item] : []));
    expect(calls.find((c) => c.tool === "editor_select")).toMatchObject({ status: "done", result: { ok: true, text: "the view was moved" } });
    const journal = (await host.readJournal("th_svc")).entries.map((entry) => entry.event);
    expect(journal.some((e) => e.type === "item.completed" && e.item.type === "toolCall" && e.item.tool === "editor_select" && e.item.result?.text === "the view was moved")).toBe(true);
  }, 20_000);

  it("refuses a turn before asking the provider when its house is not open in the service", async () => {
    const { events, heard, houses } = await run({ open: false });
    expect(events.filter((e) => e.type === "tool.call")).toHaveLength(0);
    expect(events.find((e) => e.type === "turn.completed")).toMatchObject({ status: "failed" });
    expect(heard.some((e) => e.type === "turn.opened" || e.type === "turn.step")).toBe(false);
    expect(houses.turns!.has("tu_svc")).toBe(false);
  }, 20_000);
});
