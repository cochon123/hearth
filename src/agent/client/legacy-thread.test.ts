/**
 * Conversations saved before the contract named no provider (`codexThreadId`, not `providerThread`) go on where they were: the
 * window resumes the conversation, the host resumes it on the AI, and it keeps the title the person's conversation already had.
 * A copied house's conversations do not: they start fresh, as they always did.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import { createLibraryEntry, duplicateLibraryEntryAs, libraryRootFor, readLibraryEntry } from "@/desktop/library";
import { THREADS_DIR_NAME } from "@/desktop/project-io";
import { HearthAgentHost } from "@/agent/host/agent-host";
import type { AgentCommand, AgentEvent } from "@/agent/contracts";
import { applyIndexEvent, emptyThreadEntry, nextHostThreadCommand, providerThreadOf, threadDiscussionStarted, type ThreadIndexEntry } from "./thread-index";

const settings = { model: "gpt-5.6-luna", effort: "medium" };
const fake = path.join(process.cwd(), "scripts/fake-codex-app-server.mjs");

/** What a window saved for a conversation before the upgrade: the started event says `codexThreadId`. */
const oldEvents = (threadId: string, codexThreadId: string): AgentEvent[] => [
  { type: "thread.started", threadId, codexThreadId, model: "gpt-5.6-luna", effort: "medium" } as unknown as AgentEvent,
  { type: "thread.title", threadId, title: "Bigger kitchen" },
  { type: "turn.started", threadId, turnId: "tu_old", codexTurnId: "c_turn", atMs: 1 } as unknown as AgentEvent,
  { type: "turn.completed", threadId, turnId: "tu_old", status: "completed", durationMs: 1 },
];
/** The index entry a window builds for a conversation from the events it saved. */
const indexOf = (threadId: string, events: AgentEvent[]): ThreadIndexEntry => {
  const entries = events.reduce<ThreadIndexEntry[]>((all, event) => applyIndexEvent(all, event, 1), []);
  const entry = entries.find((row) => row.threadId === threadId);
  if (!entry) throw new Error("no entry");
  return entry;
};
const commandFor = (threadId: string, entry: ThreadIndexEntry | undefined): AgentCommand | null =>
  nextHostThreadCommand({ threadId, entry, alreadyBound: false, settings, developerInstructions: "test" });

describe("a conversation saved before the upgrade", () => {
  it("is resumed with Codex's own handle, not started again", () => {
    const entry = indexOf("th_old", oldEvents("th_old", "codex_thread_7"));
    expect(providerThreadOf(entry)).toEqual({ provider: "codex", id: "codex_thread_7" });
    expect(threadDiscussionStarted(entry)).toBe(true);
    expect(commandFor("th_old", entry)).toMatchObject({ type: "thread.resume", threadId: "th_old", providerThread: { provider: "codex", id: "codex_thread_7" } });
  });

  it("is resumed on a partner with the partner's session, from the handle the old host wrote (`hearth:<provider>:<id>`)", () => {
    const entry = indexOf("th_partner", oldEvents("th_partner", "hearth:claude:session_9"));
    expect(commandFor("th_partner", entry)).toMatchObject({ type: "thread.resume", providerThread: { provider: "claude", id: "session_9" } });
    // a partner conversation that never opened a session had no handle to resume
    expect(providerThreadOf({ codexThreadId: "hearth:cursor:new" })).toEqual({ provider: "cursor", id: "new" });
    expect(providerThreadOf({ codexThreadId: "" })).toBeNull();
    expect(providerThreadOf({ codexThreadId: "   " })).toBeNull();
  });

  it("reads a saved index row of the old shape the same way, and a row that says what it means is believed", () => {
    const row = { ...emptyThreadEntry("th_row", 1), codexThreadId: "codex_row" } as unknown as ThreadIndexEntry;
    delete (row as { providerThread?: unknown }).providerThread;
    expect(commandFor("th_row", row)).toMatchObject({ type: "thread.resume", providerThread: { id: "codex_row" } });
    expect(threadDiscussionStarted(row)).toBe(true);
    // `null` is a decision (a copied house's conversation), and wins over the old field
    const copied = { ...row, providerThread: null } as ThreadIndexEntry;
    expect(commandFor("th_row", copied)).toMatchObject({ type: "thread.start" });
  });

  it("goes through the host on Codex as a resumed conversation that keeps its title", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-legacy-"));
    const events: AgentEvent[] = [];
    const host = new HearthAgentHost({ codexBin: fake, codexHome: dir, onEvent: (event) => events.push(event) });
    try {
      await host.start();
      const entry = indexOf("th_old", oldEvents("th_old", "codex_thread_7"));
      const command = commandFor("th_old", entry)!;
      expect(command.type).toBe("thread.resume");
      await host.handle(command);
      expect(events.find((e) => e.type === "thread.started")).toMatchObject({ providerThread: { provider: "codex", id: "codex_thread_7" } });
      await host.handle({ type: "turn.start", threadId: "th_old", turnId: "tu_new", input: [{ type: "text", text: "Add a bedroom next to the kitchen" }], houseContext: "{}", settings });
      for (let i = 0; i < 100 && !events.some((e) => e.type === "turn.completed" && e.turnId === "tu_new"); i++) await new Promise((r) => setTimeout(r, 30));
      await new Promise((r) => setTimeout(r, 400)); // a title, if one were to be made, is made after the first completed turn
      expect(events.some((e) => e.type === "turn.completed" && e.turnId === "tu_new" && e.status === "completed")).toBe(true);
      expect(events.some((e) => e.type === "thread.title")).toBe(false);
    } finally {
      await host.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});

describe("a copied house's conversations", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((d) => fsp.rm(d, { recursive: true, force: true })));
  });

  it("do not resume the original house's conversation, whatever shape they were saved in", async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "hearth-legacy-lib-"));
    dirs.push(dir);
    const root = libraryRootFor(dir);
    const made = await createLibraryEntry(root, "Kitchen", createSampleHouse("2026-01-01T00:00:00.000Z"));
    const threads = path.join(made.path, THREADS_DIR_NAME);
    await fsp.mkdir(threads, { recursive: true });
    // one conversation saved the old way, one the new way, and an index of the old shape
    await fsp.writeFile(path.join(threads, "th_oldway.jsonl"), oldEvents("th_oldway", "codex_original").map((event) => JSON.stringify({ event })).join("\n") + "\n");
    await fsp.writeFile(path.join(threads, "th_newway.jsonl"), [{ type: "thread.started", threadId: "th_newway", providerThread: { provider: "codex", id: "codex_new_original" }, model: "m", effort: "e" }].map((event) => JSON.stringify({ event })).join("\n") + "\n");
    await fsp.writeFile(path.join(threads, "index.json"), JSON.stringify([
      { ...emptyThreadEntry("th_oldway", 1), providerThread: undefined, codexThreadId: "codex_original" },
      { ...emptyThreadEntry("th_newway", 1), providerThread: { provider: "codex", id: "codex_new_original" } },
    ]));

    const copy = (await duplicateLibraryEntryAs(root, made.id, "house_copy_of_kitchen", "Kitchen copy", "", made.model))!;
    expect(copy).toBeTruthy();
    expect(await readLibraryEntry(root, copy.id)).toBeTruthy();
    const copiedThreads = path.join(copy.path, THREADS_DIR_NAME);
    const files = (await fsp.readdir(copiedThreads)).filter((f) => f.endsWith(".jsonl"));
    expect(files).toHaveLength(2);
    for (const file of files) {
      const rows = (await fsp.readFile(path.join(copiedThreads, file), "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l).event as AgentEvent);
      const threadId = (rows[0] as { threadId: string }).threadId;
      const entry = indexOf(threadId, rows);
      expect(commandFor(threadId, entry), file).toMatchObject({ type: "thread.start" });
      expect(JSON.stringify(rows)).not.toMatch(/codex_original|codex_new_original|codexThreadId/);
    }
    const index = JSON.parse(await fsp.readFile(path.join(copiedThreads, "index.json"), "utf8")) as ThreadIndexEntry[];
    expect(index).toHaveLength(2);
    for (const row of index) {
      expect(commandFor(row.threadId, row), row.threadId).toMatchObject({ type: "thread.start" });
      expect(threadDiscussionStarted({ ...row, turnCount: 0 })).toBe(false);
    }
  });
});
