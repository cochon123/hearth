import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Journal, type AgentEvent, type JournalEntry } from "@hearth/ai-loop";
import { FileJournalStore } from "./journal-files";

const dirs: string[] = [];
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-journal-files-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

const started = (threadId: string, turnId: string): AgentEvent => ({ type: "turn.started", threadId, turnId, atMs: 1 });
const entry = (seq: number, event: AgentEvent = started("a", `t${seq}`)): JournalEntry => ({ seq, atMs: seq, event });

describe("the journal on disk", () => {
  it("keeps a line per entry, reads from a cursor, and says what the last number is", () => {
    const store = new FileJournalStore(path.join(tmp(), "journal"));
    expect(store.lastSeq("a")).toBe(0);
    expect(store.read("a", 0, 10)).toEqual([]);
    store.write("a", [entry(1), entry(2)], "e1");
    store.write("a", [entry(3)], "e1");
    store.write("b", [entry(1, started("b", "t1"))], "e1");
    expect(store.lastSeq("a")).toBe(3);
    expect(store.read("a", 1, 10).map((e) => e.seq)).toEqual([2, 3]);
    expect(store.read("a", 0, 2).map((e) => e.seq)).toEqual([1, 2]);
    expect(store.lastSeq("b")).toBe(1);
    store.remove("a");
    expect(store.lastSeq("a")).toBe(0);
    expect(store.lastSeq("b")).toBe(1);
  });

  it("finds the last entry however long the last line is, and with words that are not plain ASCII in it", () => {
    const store = new FileJournalStore(tmp());
    const long: AgentEvent = { type: "item.completed", threadId: "a", turnId: "t", atMs: 1, item: { type: "agentMessage", id: "m", text: "É".repeat(200_000) } };
    store.write("a", [entry(1), entry(2, long)], "e1");
    expect(store.lastSeq("a")).toBe(2);
    expect((store.read("a", 1, 5)[0]!.event as { item: { text: string } }).item.text.length).toBe(200_000);
  });

  it("skips a line a crash tore, and writes the next entry on a line of its own", () => {
    const dir = tmp();
    const store = new FileJournalStore(dir);
    store.write("a", [entry(1), entry(2)], "e1");
    fs.appendFileSync(path.join(dir, "a.jsonl"), '{"seq":3,"atMs":3,"event":{"type":"turn.sta');
    expect(store.lastSeq("a")).toBe(2);
    expect(store.read("a", 0, 10).map((e) => e.seq)).toEqual([1, 2]);
    store.write("a", [entry(3)], "e1");
    expect(store.read("a", 0, 10).map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it("lets a journal go on numbering where an earlier run of the app left off, and read what it kept", async () => {
    const dir = tmp();
    const first = new Journal({ store: new FileJournalStore(dir) });
    first.append(started("th_1", "t1"));
    first.append({ type: "turn.completed", threadId: "th_1", turnId: "t1", status: "completed", durationMs: 1 });
    const later = new Journal({ store: new FileJournalStore(dir), memoryLimit: 1 });
    expect(later.append(started("th_1", "t2"))?.seq).toBe(3);
    expect(later.epochOf("th_1")).toBe(first.epochOf("th_1")); // the same beginning: every place a window holds is still good
    const page = await later.read("th_1", 0);
    expect(page.entries.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it("keeps the epoch in the file, and a journal that has begun again replaces the file", () => {
    const store = new FileJournalStore(tmp());
    expect(store.epoch("a")).toBeNull();
    store.write("a", [entry(1)], "e1");
    expect(store.epoch("a")).toBe("e1");
    store.write("a", [entry(2)], "e1");
    expect(store.read("a", 0, 10).map((e) => e.seq)).toEqual([1, 2]);
    store.write("a", [entry(1, started("a", "again"))], "e2");
    expect(store.epoch("a")).toBe("e2");
    expect(store.read("a", 0, 10).map((e) => e.seq)).toEqual([1]);
    expect(store.lastSeq("a")).toBe(1);
  });

  it("does not let a conversation id leave its folder", () => {
    const dir = tmp();
    const store = new FileJournalStore(path.join(dir, "journal"));
    store.write("../../escape", [entry(1, started("../../escape", "t"))], "e1");
    expect(fs.readdirSync(path.join(dir, "journal"))).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, "escape.jsonl"))).toBe(false);
  });

  it("reads a long conversation a page at a time without reading the file again for each page", async () => {
    const dir = path.join(tmp(), "journal");
    const store = new FileJournalStore(dir);
    const count = 4000;
    store.write("long", Array.from({ length: count }, (_, i) => entry(i + 1, { type: "item.completed", threadId: "long", turnId: "t", atMs: 1, item: { type: "agentMessage", id: `m${i}`, text: "word ".repeat(40) } })), "e1");
    const size = fs.statSync(path.join(dir, "long.jsonl")).size;
    const journal = new Journal({ store: new FileJournalStore(dir), memoryLimit: 1 }); // a new life of the host: nothing in memory
    let bytes = 0;
    const realSync = fs.readSync;
    const realFile = fs.readFileSync;
    const syncSpy = vi.spyOn(fs, "readSync").mockImplementation(((...args: unknown[]) => {
      const read = (realSync as (...a: unknown[]) => number)(...args);
      bytes += read;
      return read;
    }) as typeof fs.readSync);
    const fileSpy = vi.spyOn(fs, "readFileSync").mockImplementation(((...args: unknown[]) => {
      const text = (realFile as (...a: unknown[]) => string | Buffer)(...args);
      bytes += typeof text === "string" ? Buffer.byteLength(text) : text.length;
      return text;
    }) as typeof fs.readFileSync);
    let all: JournalEntry[];
    try {
      all = await journal.readAll("long");
    } finally {
      syncSpy.mockRestore();
      fileSpy.mockRestore();
    }
    expect(all.map((e) => e.seq)).toEqual(Array.from({ length: count }, (_, i) => i + 1));
    // 8 pages of 500: once for where the lines are, once for the lines. Reading the whole file for each page would be eight times the file.
    expect(bytes).toBeLessThan(size * 3.5);
  });

  it("keeps its index right across its own appends and notices a file that changed under it", () => {
    const dir = path.join(tmp(), "journal");
    const store = new FileJournalStore(dir);
    store.write("a", [entry(1), entry(2)], "e1");
    expect(store.read("a", 0, 10).map((e) => e.seq)).toEqual([1, 2]); // the index is built
    store.write("a", [entry(3), entry(4)], "e1");
    expect(store.read("a", 2, 10).map((e) => e.seq)).toEqual([3, 4]);
    // another process appends to the file
    fs.appendFileSync(path.join(dir, "a.jsonl"), JSON.stringify(entry(5)) + "\n");
    expect(store.read("a", 3, 10).map((e) => e.seq)).toEqual([4, 5]);
    expect(store.read("a", 5, 10)).toEqual([]);
    expect(store.read("a", 1, 2).map((e) => e.seq)).toEqual([2, 3]);
  });

  it("deletes a conversation's file, and with it the memory of where its lines were", () => {
    const dir = path.join(tmp(), "journal");
    const store = new FileJournalStore(dir);
    store.write("a", [entry(1)], "e1");
    expect(store.read("a", 0, 5)).toHaveLength(1);
    store.remove("a");
    expect(fs.existsSync(path.join(dir, "a.jsonl"))).toBe(false);
    expect(store.read("a", 0, 5)).toEqual([]);
    store.write("a", [entry(1, started("a", "again"))], "e2");
    expect((store.read("a", 0, 5)[0]!.event as { turnId: string }).turnId).toBe("again");
  });

  it("has an age limit: what nothing has written to for long goes, and what is recent stays", () => {
    const dir = path.join(tmp(), "journal");
    const store = new FileJournalStore(dir);
    store.write("old", [entry(1)], "e1");
    store.write("recent", [entry(1, started("recent", "t"))], "e1");
    const day = 24 * 60 * 60 * 1000;
    const longAgo = new Date(Date.now() - 40 * day);
    fs.utimesSync(path.join(dir, "old.jsonl"), longAgo, longAgo);
    expect(store.sweep(30 * day)).toBe(1);
    expect(fs.existsSync(path.join(dir, "old.jsonl"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "recent.jsonl"))).toBe(true);
    expect(store.sweep(30 * day)).toBe(0);
  });

  it("sets a file of another beginning of the journal aside, never deletes it (a second host on the folder would lose its conversation)", () => {
    const dir = path.join(tmp(), "journal");
    const store = new FileJournalStore(dir);
    store.write("a", [entry(1), entry(2)], "theirs");
    const other = new FileJournalStore(dir); // another host, with another epoch for the same conversation id
    other.write("a", [entry(1, started("a", "mine"))], "mine");
    const names = fs.readdirSync(dir).sort();
    expect(names).toEqual(["a.jsonl", "a.jsonl.theirs.old"]);
    expect(other.epoch("a")).toBe("mine");
    const aside = fs.readFileSync(path.join(dir, "a.jsonl.theirs.old"), "utf8");
    expect(aside).toContain('"theirs"');
    expect(aside.split("\n").filter(Boolean)).toHaveLength(3); // the header and both entries, intact
    // and what is set aside is cleared after two days
    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    fs.utimesSync(path.join(dir, "a.jsonl.theirs.old"), old, old);
    expect(store.sweep(30 * 24 * 60 * 60 * 1000)).toBe(1);
    expect(fs.readdirSync(dir)).toEqual(["a.jsonl"]);
  });
});
