import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { HouseModel } from "@/core/model/types";
import { parseHouseModel, safeParseHouseModel } from "@/core/model/schema";
import type { ThreadLogInfo } from "@/desktop/bridge";

export const HOUSE_FILE_NAME = "house.hearth.json";
export const MAX_HOUSE_BYTES = 8 * 1024 * 1024;
const MAX_PROJECT_NAME_LENGTH = 80;
export const THREADS_DIR_NAME = ".hearth/threads";
const MAX_THREAD_LOG_BYTES = 32 * 1024 * 1024;
const MAX_THREAD_ID_LENGTH = 80;

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
const WINDOWS_FORBIDDEN_CHARS = /[<>:"|?*]/;
const writeQueues = new Map<string, Promise<void>>();
const THREAD_LOG_CACHE_LIMIT = 16;
const THREAD_LOG_CHECKPOINT_INTERVAL = 64;
const THREAD_LOG_HEAD_SAMPLE_BYTES = 64;

interface ThreadLogCheckpoint {
  seq: number;
  offset: number;
}

interface ThreadLogReadCache {
  size: number;
  mtimeMs: number;
  ino: number;
  head: string;
  checkpoints: ThreadLogCheckpoint[];
}

const threadLogReadCache = new Map<string, ThreadLogReadCache>();

export class ProjectIoError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ProjectIoError";
    this.code = code;
  }
}

export interface HearthProjectRecord {
  name: string;
  path: string;
  model: HouseModel;
}

interface DirectoryPicker {
  pickDirectory(opts: { title: string; defaultPath?: string }): Promise<string | null>;
}

export function sameResolvedPath(a: string, b: string): boolean {
  return path.resolve(a) === path.resolve(b);
}

export function assertInsideRoot(root: string, target: string): string {
  const rootResolved = path.resolve(root);
  const targetResolved = path.resolve(target);
  const rel = path.relative(rootResolved, targetResolved);
  if (rel === "") return targetResolved;
  if (path.isAbsolute(rel) || rel === ".." || rel.startsWith(`..${path.sep}`) || rel.startsWith("..")) {
    throw new ProjectIoError("path-escape", "Path escapes the project directory.");
  }
  return targetResolved;
}

export function validateProjectName(name: string): string {
  if (typeof name !== "string") {
    throw new ProjectIoError("invalid-name", "Project name must be a string.");
  }
  if (/[\u0000-\u001f]/.test(name)) {
    throw new ProjectIoError("invalid-name", "Project name contains control characters.");
  }
  if (/[\\/]/.test(name) || name.includes("..")) {
    throw new ProjectIoError("invalid-name", "Project name cannot contain path separators or '..'.");
  }
  if (WINDOWS_FORBIDDEN_CHARS.test(name) || name.includes(":")) {
    throw new ProjectIoError("invalid-name", "Project name contains characters that are invalid on Windows.");
  }
  const trimmed = name.trim();
  if (!trimmed) throw new ProjectIoError("invalid-name", "Project name is empty.");
  if (/[. ]$/.test(trimmed)) {
    throw new ProjectIoError("invalid-name", "Project name cannot end with a space or a dot.");
  }
  if (trimmed.length > MAX_PROJECT_NAME_LENGTH) {
    throw new ProjectIoError(
      "invalid-name",
      `Project name must be at most ${MAX_PROJECT_NAME_LENGTH} characters.`,
    );
  }
  if (trimmed === "." || trimmed.startsWith(".")) {
    throw new ProjectIoError("invalid-name", "Project name cannot be hidden or relative.");
  }
  if (WINDOWS_RESERVED.test(trimmed)) {
    throw new ProjectIoError("invalid-name", "Project name is a reserved Windows device name.");
  }
  return trimmed;
}

export function parseProjectModel(data: unknown, byteLength?: number): HouseModel {
  if (byteLength !== undefined && byteLength > MAX_HOUSE_BYTES) {
    throw new ProjectIoError("too-large", `House file exceeds ${MAX_HOUSE_BYTES} bytes.`);
  }
  if (data && typeof data === "object" && "model" in data && "v" in data) {
    const parsed = safeParseHouseModel((data as { model: unknown }).model);
    if (!parsed.success) throw new ProjectIoError("invalid-model", parsed.message);
    return parsed.data;
  }
  const parsed = safeParseHouseModel(data);
  if (!parsed.success) throw new ProjectIoError("invalid-model", parsed.message);
  return parsed.data;
}

function uniqueTempPath(filePath: string, kind: "tmp" | "bak"): string {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const nonce = crypto.randomBytes(8).toString("hex");
  return path.join(dir, `.${base}.${kind}.${process.pid}.${Date.now()}.${nonce}`);
}

async function unlinkQuiet(filePath: string): Promise<void> {
  await fs.rm(filePath, { force: true }).catch(() => undefined);
}

export async function enqueueFileWrite(filePath: string, task: () => Promise<void>): Promise<void> {
  const key = path.resolve(filePath);
  const previous = writeQueues.get(key) ?? Promise.resolve();
  const next = previous.then(task, task);
  const tracked = next.then(
    () => undefined,
    () => undefined,
  );
  writeQueues.set(key, tracked);
  try {
    await next;
  } finally {
    if (writeQueues.get(key) === tracked) writeQueues.delete(key);
  }
}

/**
 * Move `tmp` into `filePath`. POSIX rename replaces atomically. On Windows
 * EPERM/EACCES/EEXIST, copy the last-good destination aside first, then copy
 * the temp over it — never unlink/rename away the live file until the new
 * bytes are in place. If the replace fails, restore from the unique backup.
 */
async function commitTempFile(
  tmp: string,
  filePath: string,
  options?: { forceCopyReplace?: boolean },
): Promise<void> {
  if (!options?.forceCopyReplace) {
    try {
      await fs.rename(tmp, filePath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST" && code !== "EPERM" && code !== "EACCES" && code !== "EBUSY") {
        throw err;
      }
    }
  }

  let destExists = false;
  try {
    destExists = (await fs.stat(filePath)).isFile();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  const backup = destExists ? uniqueTempPath(filePath, "bak") : undefined;
  if (backup) await fs.copyFile(filePath, backup);

  try {
    await fs.copyFile(tmp, filePath);
    if (backup) await unlinkQuiet(backup);
  } catch (err) {
    if (backup) {
      try {
        await fs.copyFile(backup, filePath);
        await unlinkQuiet(backup);
      } catch {
        /* live file may be damaged; leave the unique backup for recovery */
      }
    }
    throw err;
  }
}

/**
 * Replace `filePath` with `contents`. Never deletes the last good destination
 * before a successful replacement. Unique temps are always cleaned up, including
 * write/sync failures. Writes to the same path are serialized.
 */
export async function atomicWriteFile(
  filePath: string,
  contents: string,
  options?: { forceCopyReplace?: boolean; maxBytes?: number },
): Promise<void> {
  const payload = Buffer.from(contents, "utf8");
  const cap = options?.maxBytes ?? MAX_HOUSE_BYTES;
  if (payload.byteLength > cap) {
    throw new ProjectIoError("too-large", `House file exceeds ${cap} bytes.`);
  }
  await enqueueFileWrite(filePath, async () => {
    const tmp = uniqueTempPath(filePath, "tmp");
    try {
      await fs.writeFile(tmp, payload);
      const handle = await fs.open(tmp, "r+");
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
      await commitTempFile(tmp, filePath, options);
    } finally {
      await unlinkQuiet(tmp);
    }
  });
}

/** A house to be shared: the old format, and its history beside it (`hearthHistory`) when it has one. Readers of the old format ignore the key. */
export function serializeHouseCopy(model: HouseModel, history?: string): string {
  return history ? `${JSON.stringify({ ...model, hearthHistory: history }, null, 2)}\n` : serializeHouseModel(model);
}

export function serializeHouseModel(model: HouseModel): string {
  parseHouseModel(model);
  return `${JSON.stringify(model, null, 2)}\n`;
}

export function houseFileForDir(projectDir: string): string {
  const file = path.join(projectDir, HOUSE_FILE_NAME);
  return assertInsideRoot(projectDir, file);
}

async function readHouseFileBounded(filePath: string): Promise<Buffer> {
  let handle;
  try {
    handle = await fs.open(filePath, "r");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ProjectIoError("not-a-project", `No house file at ${filePath}.`);
    }
    throw err;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new ProjectIoError("not-a-project", `${filePath} is not a file.`);
    }
    if (stat.size > MAX_HOUSE_BYTES) {
      throw new ProjectIoError("too-large", `House file exceeds ${MAX_HOUSE_BYTES} bytes.`);
    }
    const buf = Buffer.alloc(Number(stat.size));
    const { bytesRead } = await handle.read(buf, 0, buf.byteLength, 0);
    if (bytesRead > MAX_HOUSE_BYTES) {
      throw new ProjectIoError("too-large", `House file exceeds ${MAX_HOUSE_BYTES} bytes.`);
    }
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export async function readProjectDir(projectDir: string): Promise<HearthProjectRecord> {
  const resolved = path.resolve(projectDir);
  const housePath = houseFileForDir(resolved);
  let raw: Buffer;
  try {
    raw = await readHouseFileBounded(housePath);
  } catch (err) {
    if (!(err instanceof ProjectIoError) || err.code !== "not-a-project") throw err;
    const entries = await fs.readdir(resolved).catch(() => [] as string[]);
    const alt = entries.find((entry) => entry.endsWith(".hearth.json") && !entry.startsWith("."));
    if (!alt) throw err;
    const altPath = assertInsideRoot(resolved, path.join(resolved, alt));
    raw = await readHouseFileBounded(altPath);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new ProjectIoError("invalid-model", "The house file is not valid JSON.");
  }
  const model = parseProjectModel(json, raw.byteLength);
  return { name: model.name, path: resolved, model };
}

export async function writeProjectModel(
  projectDir: string,
  model: HouseModel,
): Promise<HearthProjectRecord> {
  const resolved = path.resolve(projectDir);
  const parsed = parseProjectModel(model);
  const file = houseFileForDir(resolved);
  await atomicWriteFile(file, serializeHouseModel(parsed));
  return { name: parsed.name, path: resolved, model: parsed };
}

/** Best-effort undo of a directory we just created. Never recursively deletes extra files. */
export async function cleanupNewProjectDir(projectDir: string): Promise<void> {
  const resolved = path.resolve(projectDir);
  const house = houseFileForDir(resolved);
  await unlinkQuiet(house);
  let entries: string[] = [];
  try {
    entries = await fs.readdir(resolved);
  } catch {
    return;
  }
  for (const name of entries) {
    if (name.startsWith(`.${HOUSE_FILE_NAME}.`) && (name.includes(".tmp.") || name.includes(".bak."))) {
      await unlinkQuiet(path.join(resolved, name));
    }
  }
  try {
    await fs.rmdir(resolved);
  } catch {
    /* leftover unrelated files stay */
  }
}

export async function createProjectDir(
  picker: DirectoryPicker,
  name: string,
  model: HouseModel,
): Promise<HearthProjectRecord | null> {
  const folderName = validateProjectName(name);
  const parsed = parseProjectModel(model);
  const parent = await picker.pickDirectory({
    title: "Choose a folder for this Hearth project",
  });
  if (!parent) return null;
  const parentResolved = path.resolve(parent);
  const dest = assertInsideRoot(parentResolved, path.join(parentResolved, folderName));
  if (dest === parentResolved) {
    throw new ProjectIoError("invalid-name", "Project folder cannot be the parent folder.");
  }
  try {
    const stat = await fs.stat(dest);
    if (stat.isDirectory() || stat.isFile()) {
      throw new ProjectIoError(
        "exists",
        `A file or folder already exists at ${dest}. Hearth will not overwrite it.`,
      );
    }
  } catch (err) {
    if (err instanceof ProjectIoError) throw err;
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  await fs.mkdir(dest, { recursive: false });
  try {
    return await writeProjectModel(dest, { ...parsed, name: parsed.name || folderName });
  } catch (err) {
    await cleanupNewProjectDir(dest);
    throw err;
  }
}

export async function openProjectDir(picker: DirectoryPicker): Promise<HearthProjectRecord | null> {
  const chosen = await picker.pickDirectory({
    title: "Open a Hearth project folder",
  });
  if (!chosen) return null;
  return readProjectDir(chosen);
}

function validateThreadId(threadId: string): string {
  if (typeof threadId !== "string") {
    throw new ProjectIoError("invalid-thread", "Thread id must be a string.");
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(threadId) || threadId.length > MAX_THREAD_ID_LENGTH) {
    throw new ProjectIoError("invalid-thread", "Thread id is invalid.");
  }
  return threadId;
}

function threadsDirFor(projectDir: string): string {
  const resolved = path.resolve(projectDir);
  return assertInsideRoot(resolved, path.join(resolved, ...THREADS_DIR_NAME.split("/")));
}

function threadLogFile(projectDir: string, threadId: string): string {
  const id = validateThreadId(threadId);
  const dir = threadsDirFor(projectDir);
  return assertInsideRoot(dir, path.join(dir, `${id}.jsonl`));
}

function serializeLogLine(line: unknown): string {
  if (line === undefined) {
    throw new ProjectIoError("invalid-thread", "Thread log line is empty.");
  }
  if (typeof line === "string") {
    const trimmed = line.trim();
    if (!trimmed) throw new ProjectIoError("invalid-thread", "Thread log line is empty.");
    if (trimmed.includes("\n") || trimmed.includes("\r")) {
      throw new ProjectIoError("invalid-thread", "Thread log line cannot contain newlines.");
    }
    try {
      JSON.parse(trimmed);
    } catch {
      throw new ProjectIoError("invalid-thread", "Thread log line is not valid JSON.");
    }
    return trimmed;
  }
  const text = JSON.stringify(line);
  if (typeof text !== "string") {
    throw new ProjectIoError("invalid-thread", "Thread log line is not JSON-serializable.");
  }
  return text;
}

/**
 * Append JSONL rows to `<project>/.hearth/threads/<threadId>.jsonl`.
 * Writes to the same thread file are serialized. Never persists secrets beyond
 * what the caller already put in `lines`.
 */
export async function saveThreadLog(
  projectDir: string,
  threadId: string,
  lines: unknown[],
): Promise<void> {
  if (!Array.isArray(lines)) {
    throw new ProjectIoError("invalid-thread", "Thread log lines must be an array.");
  }
  if (lines.length === 0) return;
  const serialized = lines.map(serializeLogLine);
  const payload = `${serialized.join("\n")}\n`;
  const extra = Buffer.byteLength(payload, "utf8");
  if (extra > MAX_THREAD_LOG_BYTES) {
    throw new ProjectIoError("too-large", `Thread log exceeds ${MAX_THREAD_LOG_BYTES} bytes.`);
  }
  const file = threadLogFile(projectDir, threadId);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await enqueueFileWrite(file, async () => {
    let existing = 0;
    try {
      existing = (await fs.stat(file)).size;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    if (existing + extra > MAX_THREAD_LOG_BYTES) {
      throw new ProjectIoError("too-large", `Thread log exceeds ${MAX_THREAD_LOG_BYTES} bytes.`);
    }
    await fs.appendFile(file, payload, { encoding: "utf8" });
  });
}

/**
 * Delete `<project>/.hearth/threads/<threadId>.jsonl`. Missing files are a
 * no-op returning false. Serialized with appends so a concurrent write cannot
 * slip in after the unlink and silently resurrect the conversation.
 */
export async function deleteThreadLog(projectDir: string, threadId: string): Promise<boolean> {
  const file = threadLogFile(projectDir, threadId);
  let deleted = false;
  await enqueueFileWrite(file, async () => {
    try {
      await fs.rm(file);
      deleted = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  });
  threadLogReadCache.delete(path.resolve(file));
  return deleted;
}

export async function listThreads(projectDir: string): Promise<ThreadLogInfo[]> {
  const dir = threadsDirFor(projectDir);
  let entries: string[] = [];
  try {
    entries = await fs.readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const out: ThreadLogInfo[] = [];
  for (const name of entries) {
    if (!name.endsWith(".jsonl") || name.startsWith(".")) continue;
    const threadId = name.slice(0, -".jsonl".length);
    try {
      validateThreadId(threadId);
    } catch {
      continue;
    }
    const file = assertInsideRoot(dir, path.join(dir, name));
    try {
      const stat = await fs.stat(file);
      if (!stat.isFile()) continue;
      out.push({ threadId, updatedAtMs: stat.mtimeMs, bytes: stat.size });
    } catch {
      continue;
    }
  }
  out.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return out;
}

/**
 * Read JSONL rows. When `beforeSeq` is set, keep rows with `seq < beforeSeq`
 * (or 1-based line index if a row has no `seq`). `limit` takes the most recent
 * matching rows.
 */
export async function readThreadLog(
  projectDir: string,
  threadId: string,
  options: { beforeSeq?: number; afterSeq?: number; limit?: number } = {},
): Promise<unknown[]> {
  const file = threadLogFile(projectDir, threadId);
  let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
  try {
    handle = await fs.open(file, "r");
    const stat = await handle.stat();
    if (!stat.isFile()) return [];
    if (stat.size > MAX_THREAD_LOG_BYTES) {
      throw new ProjectIoError("too-large", `Thread log exceeds ${MAX_THREAD_LOG_BYTES} bytes.`);
    }
    const key = path.resolve(file);
    const oldCache = threadLogReadCache.get(key);
    if (oldCache) {
      threadLogReadCache.delete(key);
      threadLogReadCache.set(key, oldCache);
    }
    const headBytes = Buffer.allocUnsafe(Math.min(stat.size, THREAD_LOG_HEAD_SAMPLE_BYTES));
    if (headBytes.length > 0) await handle.read(headBytes, 0, headBytes.length, 0);
    const head = headBytes.toString("hex");
    const samePrefix = Boolean(oldCache && head.startsWith(oldCache.head));
    const sameFile = Boolean(
      oldCache && oldCache.ino === stat.ino && stat.size >= oldCache.size && samePrefix,
    );
    const unchanged = Boolean(sameFile && oldCache!.size === stat.size && oldCache!.mtimeMs === stat.mtimeMs);
    const appendOnly = Boolean(sameFile && oldCache!.size < stat.size);
    let startOffset = 0;
    let startSeq = 1;
    let checkpoints: ThreadLogCheckpoint[] = [];
    if (options.afterSeq !== undefined && (unchanged || appendOnly) && oldCache) {
      const targetSeq = Math.max(1, options.afterSeq + 1);
      const checkpoint = [...oldCache.checkpoints]
        .reverse()
        .find((row) => row.seq <= targetSeq);
      if (checkpoint) {
        startOffset = checkpoint.offset;
        startSeq = checkpoint.seq;
        checkpoints = oldCache.checkpoints.filter((row) => row.offset < startOffset);
      }
    }
    if (startOffset === 0) checkpoints = [];

    const byteCount = Math.max(0, stat.size - startOffset);
    const buffer = Buffer.allocUnsafe(byteCount);
    const { bytesRead } = byteCount > 0
      ? await handle.read(buffer, 0, byteCount, startOffset)
      : { bytesRead: 0 };
    const raw = buffer.subarray(0, bytesRead).toString("utf8");
    const lastNewline = raw.lastIndexOf("\n");
    const complete = lastNewline < 0 ? "" : raw.slice(0, lastNewline + 1);
    const completeBytes = Buffer.byteLength(complete, "utf8");
    const completeEnd = startOffset + completeBytes;
    const lines = complete.split("\n");
    const rows: { seq: number; value: unknown }[] = [];
    let index = startSeq - 1;
    let offset = startOffset;
    for (let lineIndex = 0; lineIndex < lines.length - 1; lineIndex += 1) {
      const line = lines[lineIndex]!;
      const lineOffset = offset;
      offset += Buffer.byteLength(line, "utf8") + 1;
      const trimmed = line.trim();
      if (!trimmed) continue;
      index += 1;
      if ((index - 1) % THREAD_LOG_CHECKPOINT_INTERVAL === 0) {
        checkpoints.push({ seq: index, offset: lineOffset });
      }
      let value: unknown;
      try {
        value = JSON.parse(trimmed);
      } catch {
        continue;
      }
      const seq = value && typeof value === "object" && typeof (value as { seq?: unknown }).seq === "number"
        ? (value as { seq: number }).seq
        : index;
      rows.push({ seq, value });
    }
    checkpoints.push({ seq: index + 1, offset: completeEnd });
    const nextCache: ThreadLogReadCache = {
      size: completeEnd,
      mtimeMs: stat.mtimeMs,
      ino: stat.ino,
      head,
      checkpoints: checkpoints.filter((row, idx, all) =>
        idx === 0 || row.offset !== all[idx - 1]?.offset || row.seq !== all[idx - 1]?.seq,
      ),
    };
    threadLogReadCache.delete(key);
    threadLogReadCache.set(key, nextCache);
    while (threadLogReadCache.size > THREAD_LOG_CACHE_LIMIT) {
      const oldest = threadLogReadCache.keys().next().value;
      if (oldest === undefined) break;
      threadLogReadCache.delete(oldest);
    }

    let filtered = rows;
    if (typeof options.afterSeq === "number") {
      filtered = filtered.filter((row) => row.seq > options.afterSeq!);
    }
    if (typeof options.beforeSeq === "number") {
      filtered = filtered.filter((row) => row.seq < options.beforeSeq!);
    }
    const limit = options.limit;
    if (typeof limit === "number" && Number.isFinite(limit) && limit >= 0 && filtered.length > limit) {
      filtered = filtered.slice(filtered.length - limit);
    }
    return filtered.map((row) => row.value);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** Drain in-flight house and thread-log writes. Used on window close. */
export async function flushQueuedWrites(): Promise<void> {
  let pending = [...writeQueues.values()];
  while (pending.length > 0) {
    await Promise.all(pending);
    pending = [...writeQueues.values()];
  }
}
