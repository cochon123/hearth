import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentEventSchema } from "@hearth/ai-loop";
import { HearthAgentHost } from "./agent-host";
import type { AgentEvent } from "@/agent/contracts";

const fake = path.join(process.cwd(), "scripts/fake-codex-app-server.mjs");
const settings = { model: "gpt-5.6-luna", effort: "medium" };

describe("the host's turn on Codex, through the loop", () => {
  let host: HearthAgentHost | undefined;
  afterEach(async () => {
    await host?.stop();
  });

  async function runTurn(threadId: string, turnId: string, events: AgentEvent[]) {
    host = new HearthAgentHost({
      codexBin: fake,
      codexHome: fs.mkdtempSync(path.join(os.tmpdir(), "hearth-journal-")),
      onEvent: (event) => events.push(event),
    });
    await host.start();
    const wrapped = host.onEvent.bind(host);
    host.onEvent = (event) => {
      wrapped(event);
      if (event.type === "tool.call") void host!.handle({ type: "tool.result", callId: event.callId, result: { ok: true, text: "done" } });
    };
    await host.handle({ type: "thread.start", threadId, settings, developerInstructions: "test" });
    await host.handle({
      type: "turn.start", threadId, turnId, input: [{ type: "text", text: "Add a bedroom." }], houseContext: "{}", houseId: "house_a", settings,
    });
    for (let i = 0; i < 100 && !events.some((e) => e.type === "turn.completed" && e.turnId === turnId); i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  it("records the turn in order, with a place for each event, and the live-only ones left out", async () => {
    const events: AgentEvent[] = [];
    await runTurn("th_journal", "tu_journal", events);
    const journal = (await host!.readJournal("th_journal")).entries;
    expect(journal.length).toBeGreaterThan(3);
    expect(journal.map((entry) => entry.seq)).toEqual(journal.map((_, index) => index + 1));
    expect(journal[0]!.event.type).toBe("thread.started");
    // (a title, if one is made, comes after the turn ends)
    expect(journal.find((entry) => entry.event.type === "turn.completed")!.event).toMatchObject({ type: "turn.completed", status: "completed" });
    expect(journal.some((entry) => entry.event.type === "item.delta")).toBe(false);
    // what the host sent to the window is what it recorded, less the live-only events
    const sent = events.filter((e) => e.type !== "item.delta" && "threadId" in e && e.threadId === "th_journal");
    expect(journal.map((entry) => entry.event)).toEqual(sent.slice(0, journal.length));
  }, 15_000);

  it("lets a window that came back read what it missed, after the last place it saw", async () => {
    const events: AgentEvent[] = [];
    await runTurn("th_cursor", "tu_cursor", events);
    const read = await host!.readJournal("th_cursor");
    const all = read.entries;
    const seq = all.find((entry) => entry.event.type === "turn.started")!.seq;
    const missed = await host!.readJournal("th_cursor", { epoch: read.epoch!, seq });
    expect(missed.entries.length).toBe(all.length - seq);
    expect(missed.entries[0]!.seq).toBe(seq + 1);
    expect((await host!.readJournal("th_cursor", { epoch: read.epoch!, seq: all.length })).entries).toEqual([]);
    // a place from another life of the host is not a place in this one
    expect(await host!.readJournal("th_cursor", { epoch: "an-earlier-life", seq: 40 })).toMatchObject({ reset: true, entries: expect.arrayContaining([expect.objectContaining({ seq: 1 })]) });
  }, 15_000);

  it("names no provider in the ids it sends: the conversation's own handle is a reference, the turn's ids are the app's", async () => {
    const events: AgentEvent[] = [];
    await runTurn("th_ids", "tu_ids", events);
    for (const event of events) expect(agentEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(/codexThreadId|codexTurnId|"codex":\{/);
    const started = events.find((e) => e.type === "thread.started");
    expect(started).toMatchObject({ type: "thread.started", threadId: "th_ids", providerThread: { provider: "codex" } });
    expect(started!.type === "thread.started" && started!.providerThread.id).toBeTruthy();
    const turn = events.find((e) => e.type === "turn.started");
    expect(turn).toMatchObject({ threadId: "th_ids", turnId: "tu_ids", houseId: "house_a", providerTurn: { provider: "codex" } });
    const ready = events.find((e) => e.type === "host.ready");
    expect(ready).toMatchObject({ account: { installed: true, authenticated: true } });
  }, 15_000);
});

describe("the host's journal folder", () => {
  const dirs: string[] = [];
  let host: HearthAgentHost | undefined;
  afterEach(async () => {
    await host?.stop();
    host = undefined;
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });
  const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-jdir-")); dirs.push(dir); return dir; };

  it("deletes a conversation's journal when the window says the person deleted it", async () => {
    const dir = tmp();
    const journalDir = path.join(dir, "journal");
    host = new HearthAgentHost({ codexBin: fake, codexHome: dir, journalDir });
    await host.start();
    await host.handle({ type: "thread.start", threadId: "th_gone", settings, developerInstructions: "test" });
    await host.handle({ type: "turn.start", threadId: "th_gone", turnId: "tu_gone", input: [{ type: "text", text: "Hello" }], houseContext: "{}", settings });
    for (let i = 0; i < 100 && !fs.existsSync(path.join(journalDir, "th_gone.jsonl")); i++) await new Promise((r) => setTimeout(r, 30));
    expect(fs.existsSync(path.join(journalDir, "th_gone.jsonl"))).toBe(true);
    for (let i = 0; i < 100 && (host as unknown as { hasActiveTurn(): boolean }).hasActiveTurn(); i++) await new Promise((r) => setTimeout(r, 30));
    await host.handle({ type: "journal.forget", threadId: "th_gone" });
    expect(fs.existsSync(path.join(journalDir, "th_gone.jsonl"))).toBe(false);
    expect((await host.readJournal("th_gone")).entries).toEqual([]);
  }, 20_000);

  it("removes the journals of conversations nothing has written to for a month when it starts", async () => {
    const dir = tmp();
    const journalDir = path.join(dir, "journal");
    fs.mkdirSync(journalDir, { recursive: true });
    const old = path.join(journalDir, "th_old.jsonl");
    const recent = path.join(journalDir, "th_recent.jsonl");
    fs.writeFileSync(old, '{"epoch":"e"}\n');
    fs.writeFileSync(recent, '{"epoch":"e"}\n');
    const longAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    fs.utimesSync(old, longAgo, longAgo);
    host = new HearthAgentHost({ codexBin: fake, codexHome: dir, journalDir });
    await host.start();
    for (let i = 0; i < 50 && fs.existsSync(old); i++) await new Promise((r) => setTimeout(r, 20));
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(recent)).toBe(true);
  }, 15_000);
});
