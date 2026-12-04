/**
 * The journal on disk, for the hosts that have one (the desktop app and the daemon): one file per conversation,
 * `<folder>/<conversation id>.jsonl`, a line for each entry, appended as it is made.
 *
 * The first line of a file is a header, `{"epoch":"…"}`: the beginning of the conversation's journal the entries belong to, so that a host
 * that restarts goes on numbering under the same epoch and every place a window holds stays valid.
 *
 * Plain synchronous file calls: an append is a few hundred bytes, the journal never waits on it, and a store that answers at once
 * lets a conversation go on numbering where an earlier run left off with no wait. A line torn by a crash is skipped when read, and
 * the next entry is written on a line of its own.
 *
 * Reading a long conversation does not read the file once per page: the file is scanned once for where each entry's line starts (an index
 * kept in memory, kept up to date by this store's own appends, and built again if the file is found to have changed under it), and a page
 * is read from where it begins to where it ends.
 *
 * **One folder, one host.** Two hosts must not write one folder: the desktop app keeps its journal in its own data folder and the daemon in
 * the state folder, and two daemons on one state folder are not supported (they share that folder's other files too). As a last defence a file
 * that turns out to belong to another beginning of the journal is moved aside (`<name>.<epoch>.old`, removed after two days), never deleted.
 */
import fs from "node:fs";
import path from "node:path";
import type { JournalEntry, JournalStore } from "@hearth/ai-loop";

const TAIL_BLOCK = 64 * 1024;
const SCAN_BLOCK = 1024 * 1024;
/** Indexes kept in memory at once. */
const INDEXES_KEPT = 24;
/** How long a set-aside file (another beginning of a journal) is kept. */
const ASIDE_MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;

function parseHeader(line: string): string | null {
  try {
    const header = JSON.parse(line) as { epoch?: unknown; seq?: unknown };
    return typeof header.epoch === "string" && header.seq === undefined ? header.epoch : null;
  } catch {
    return null;
  }
}

function parseLine(line: string): JournalEntry | null {
  if (!line.trim()) return null;
  try {
    const entry = JSON.parse(line) as Partial<JournalEntry>;
    if (typeof entry.seq !== "number" || typeof entry.atMs !== "number" || !entry.event || typeof entry.event !== "object") return null;
    return entry as JournalEntry;
  } catch {
    return null;
  }
}

/** Where every entry's line is in a file: its number, and the bytes it covers (the newline excluded). */
interface FileIndex {
  size: number;
  seqs: number[];
  starts: number[];
  ends: number[];
}

const SEQ_PREFIX = /^\{"seq":(\d+),/;

export class FileJournalStore implements JournalStore {
  private readonly indexes = new Map<string, FileIndex>();

  constructor(private readonly dir: string) {}

  private file(threadId: string): string {
    return path.join(this.dir, `${encodeURIComponent(threadId)}.jsonl`);
  }

  private sizeOf(file: string): number {
    try {
      return fs.statSync(file).size;
    } catch {
      return 0;
    }
  }

  write(threadId: string, entries: JournalEntry[], epoch: string): void {
    if (entries.length === 0) return;
    fs.mkdirSync(this.dir, { recursive: true });
    const file = this.file(threadId);
    let size = this.sizeOf(file);
    if (size > 0) {
      const kept = this.epoch(threadId);
      if (kept !== epoch) {
        // A file of another beginning of this conversation's journal: set aside, not deleted (it may be another host's).
        try {
          fs.renameSync(file, `${file}.${(kept ?? "unknown").replace(/[^A-Za-z0-9_-]/g, "")}.old`);
        } catch {
          fs.rmSync(file, { force: true });
        }
        this.indexes.delete(file);
        size = 0;
      }
    }
    const fresh = size === 0;
    // A crash can leave the last line without its newline; start a fresh line rather than join onto it.
    const lead = !fresh && this.endsWithoutNewline(file, size) ? "\n" : "";
    const header = fresh ? `${JSON.stringify({ epoch })}\n` : "";
    const lines = entries.map((entry) => JSON.stringify(entry));
    const text = header + lead + lines.join("\n") + "\n";
    fs.appendFileSync(file, text, "utf8");
    // keep the index up to date, if one is kept and it was right up to this write
    const index = this.indexes.get(file);
    if (index && index.size === size) {
      let at = size + Buffer.byteLength(header + lead);
      for (let i = 0; i < lines.length; i += 1) {
        const bytes = Buffer.byteLength(lines[i]!);
        index.seqs.push(entries[i]!.seq);
        index.starts.push(at);
        index.ends.push(at + bytes);
        at += bytes + 1;
      }
      index.size = at;
    } else if (index) {
      this.indexes.delete(file);
    }
  }

  epoch(threadId: string): string | null {
    let fd: number;
    try {
      fd = fs.openSync(this.file(threadId), "r");
    } catch {
      return null;
    }
    try {
      const buffer = Buffer.alloc(256);
      const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
      const first = buffer.toString("utf8", 0, read).split("\n")[0] ?? "";
      return parseHeader(first);
    } finally {
      fs.closeSync(fd);
    }
  }

  lastSeq(threadId: string): number {
    const file = this.file(threadId);
    let fd: number;
    try {
      fd = fs.openSync(file, "r");
    } catch {
      return 0;
    }
    try {
      let end = fs.fstatSync(fd).size;
      let carry = "";
      // Read backwards, a block at a time, until a line parses: the last entry is nearly always in the last block.
      while (end > 0) {
        const start = Math.max(0, end - TAIL_BLOCK);
        const buffer = Buffer.alloc(end - start);
        fs.readSync(fd, buffer, 0, buffer.length, start);
        // (read as bytes-in-a-string: a block boundary can fall inside a multi-byte character, and each line is decoded whole below)
        const text = buffer.toString("latin1") + carry;
        const lines = text.split("\n");
        // the first piece may be the tail of a line that began in an earlier block
        carry = start > 0 ? lines.shift() ?? "" : "";
        for (let i = lines.length - 1; i >= 0; i--) {
          const entry = parseLine(Buffer.from(lines[i]!, "latin1").toString("utf8"));
          if (entry) return entry.seq;
        }
        end = start;
      }
      return 0;
    } finally {
      fs.closeSync(fd);
    }
  }

  /** Scan the file once, a block at a time, for where each entry's line is. */
  private buildIndex(file: string): FileIndex | null {
    let fd: number;
    try {
      fd = fs.openSync(file, "r");
    } catch {
      return null;
    }
    try {
      const size = fs.fstatSync(fd).size;
      const index: FileIndex = { size, seqs: [], starts: [], ends: [] };
      const buffer = Buffer.alloc(SCAN_BLOCK);
      let lineStart = 0;
      let head = "";
      let position = 0;
      const finish = (end: number): void => {
        if (end > lineStart) {
          const match = SEQ_PREFIX.exec(head);
          if (match) {
            index.seqs.push(Number(match[1]));
            index.starts.push(lineStart);
            index.ends.push(end);
          }
        }
        head = "";
      };
      while (position < size) {
        const read = fs.readSync(fd, buffer, 0, Math.min(SCAN_BLOCK, size - position), position);
        if (read <= 0) break;
        for (let i = 0; i < read; i += 1) {
          const at = position + i;
          if (at - lineStart < 24) head += String.fromCharCode(buffer[i]!);
          if (buffer[i] === 0x0a) {
            finish(at);
            lineStart = at + 1;
          }
        }
        position += read;
      }
      // a last line with no newline is a torn one: it is not an entry
      return index;
    } finally {
      fs.closeSync(fd);
    }
  }

  private indexOf(threadId: string): FileIndex | null {
    const file = this.file(threadId);
    const size = this.sizeOf(file);
    const kept = this.indexes.get(file);
    if (kept && kept.size === size) {
      this.indexes.delete(file);
      this.indexes.set(file, kept); // used last
      return kept;
    }
    const built = size > 0 ? this.buildIndex(file) : null;
    this.indexes.delete(file);
    if (built) {
      this.indexes.set(file, built);
      while (this.indexes.size > INDEXES_KEPT) this.indexes.delete(this.indexes.keys().next().value as string);
    }
    return built;
  }

  read(threadId: string, afterSeq: number, limit: number): JournalEntry[] {
    const index = this.indexOf(threadId);
    if (!index || index.seqs.length === 0) return [];
    // the first line whose number is past the cursor (numbers rise along the file)
    let low = 0;
    let high = index.seqs.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (index.seqs[mid]! > afterSeq) high = mid;
      else low = mid + 1;
    }
    if (low >= index.seqs.length) return [];
    const last = Math.min(index.seqs.length, low + limit) - 1;
    const from = index.starts[low]!;
    const to = index.ends[last]!;
    let fd: number;
    try {
      fd = fs.openSync(this.file(threadId), "r");
    } catch {
      return [];
    }
    try {
      const buffer = Buffer.alloc(to - from);
      fs.readSync(fd, buffer, 0, buffer.length, from);
      const out: JournalEntry[] = [];
      for (const line of buffer.toString("utf8").split("\n")) {
        const entry = parseLine(line);
        if (entry && entry.seq > afterSeq) out.push(entry);
      }
      return out;
    } finally {
      fs.closeSync(fd);
    }
  }

  remove(threadId: string): void {
    const file = this.file(threadId);
    this.indexes.delete(file);
    try {
      fs.unlinkSync(file);
    } catch {
      /* nothing was kept */
    }
  }

  /**
   * Remove the conversations nothing has written to for longer than `maxAgeMs` (a person's deleted conversations the host was never told
   * of, and ones long forgotten), and the files set aside after two days. Returns how many files went.
   */
  sweep(maxAgeMs: number, now = Date.now()): number {
    let removed = 0;
    let names: string[];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return 0;
    }
    for (const name of names) {
      const aside = name.endsWith(".old");
      if (!aside && !name.endsWith(".jsonl")) continue;
      const file = path.join(this.dir, name);
      try {
        if (now - fs.statSync(file).mtimeMs <= (aside ? ASIDE_MAX_AGE_MS : maxAgeMs)) continue;
        fs.unlinkSync(file);
        this.indexes.delete(file);
        removed += 1;
      } catch {
        /* gone already, or not ours to remove */
      }
    }
    return removed;
  }

  private endsWithoutNewline(file: string, size: number): boolean {
    let fd: number;
    try {
      fd = fs.openSync(file, "r");
    } catch {
      return false;
    }
    try {
      const last = Buffer.alloc(1);
      fs.readSync(fd, last, 0, 1, size - 1);
      return last[0] !== 0x0a;
    } finally {
      fs.closeSync(fd);
    }
  }
}
