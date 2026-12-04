import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { HouseModel } from "@/core/model/types";
import { safeParseHouseModel } from "@/core/model/schema";
import { createId } from "@/core/ids";
import { parseLibraryImport } from "@/library/import";
import { validateLibraryId, type LibraryEntrySummary, type LibraryMeta } from "@/library/types";
import {
  MAX_HOUSE_BYTES,
  ProjectIoError,
  atomicWriteFile,
  assertInsideRoot,
  enqueueFileWrite,
  parseProjectModel,
  readProjectDir,
  validateProjectName,
  THREADS_DIR_NAME,
} from "./project-io";

const LIBRARY_DIR_NAME = "library";
const LIBRARY_HOUSE_FILE = "house.json";
const LIBRARY_META_FILE = "meta.json";
/** The history of a house (stage 4 of the switch-over): the text the studio writes, beside `house.json`, which is the old-format copy derived from it. */
const LIBRARY_HISTORY_FILE = "house.history.json";
/** A history grows with every edit and is not a house file: its own, larger cap (the largest local house is 2 MB after its first edit). */
export const MAX_HISTORY_BYTES = 64 * 1024 * 1024;
const LIBRARY_EXPORTS_LOG = "exports.log";

interface LibraryEntry {
  id: string;
  name: string;
  path: string;
  model: HouseModel;
  meta: LibraryMeta;
}

export function libraryRootFor(userDataDir: string): string {
  return path.join(path.resolve(userDataDir), LIBRARY_DIR_NAME);
}

export function libraryEntryDir(libraryRoot: string, id: string): string {
  const clean = validateLibraryId(id);
  const root = path.resolve(libraryRoot);
  return assertInsideRoot(root, path.join(root, clean));
}

function houseFileForEntry(entryDir: string): string {
  const root = path.resolve(entryDir);
  return assertInsideRoot(root, path.join(root, LIBRARY_HOUSE_FILE));
}

function historyFileForEntry(entryDir: string): string {
  const root = path.resolve(entryDir);
  return assertInsideRoot(root, path.join(root, LIBRARY_HISTORY_FILE));
}

function metaFileForEntry(entryDir: string): string {
  const root = path.resolve(entryDir);
  return assertInsideRoot(root, path.join(root, LIBRARY_META_FILE));
}

function nowIso(): string {
  return new Date().toISOString();
}

function buildMeta(id: string, model: HouseModel, extra?: Partial<LibraryMeta>): LibraryMeta {
  const now = nowIso();
  return {
    name: model.name,
    createdAt: now,
    updatedAt: now,
    schemaVersion: 1,
    elementCount: Object.keys(model.elements ?? {}).length,
    ...extra,
    id,
  };
}

async function writeMeta(entryDir: string, meta: LibraryMeta): Promise<void> {
  await atomicWriteFile(metaFileForEntry(entryDir), `${JSON.stringify(meta, null, 2)}\n`);
}

async function readMeta(entryDir: string): Promise<LibraryMeta | null> {
  try {
    const raw = await fs.readFile(metaFileForEntry(entryDir), "utf8");
    const parsed = JSON.parse(raw) as LibraryMeta;
    if (!parsed || typeof parsed.id !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

async function readHouseFile(entryDir: string): Promise<{ model: HouseModel; bytes: number }> {
  const file = houseFileForEntry(entryDir);
  let stat;
  try {
    stat = await fs.stat(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ProjectIoError("not-a-project", `No house at ${file}.`);
    }
    throw err;
  }
  if (!stat.isFile()) throw new ProjectIoError("not-a-project", `${file} is not a file.`);
  if (stat.size > MAX_HOUSE_BYTES) {
    throw new ProjectIoError("too-large", `House file exceeds ${MAX_HOUSE_BYTES} bytes.`);
  }
  const raw = await fs.readFile(file, "utf8");
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ProjectIoError("invalid-model", "The house file is not valid JSON.");
  }
  // house.json stores the bare model (not the {v,model} envelope).
  const parsed = safeParseHouseModel(
    json && typeof json === "object" && "model" in (json as object)
      ? (json as { model: unknown }).model
      : json,
  );
  if (!parsed.success) throw new ProjectIoError("invalid-model", parsed.message);
  return { model: parsed.data, bytes: stat.size };
}

export async function listLibrary(libraryRoot: string): Promise<LibraryEntrySummary[]> {
  const root = path.resolve(libraryRoot);
  let names: string[] = [];
  try {
    names = await fs.readdir(root);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const out: LibraryEntrySummary[] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    try {
      validateLibraryId(name);
    } catch {
      continue;
    }
    const dir = libraryEntryDir(root, name);
    try {
      const stat = await fs.stat(houseFileForEntry(dir));
      if (!stat.isFile()) continue;
      const meta = await readMeta(dir);
      out.push({
        id: name,
        name: meta?.name ?? name,
        updatedAtMs: Math.max(stat.mtimeMs, meta ? Date.parse(meta.updatedAt) || 0 : 0),
        bytes: stat.size,
      });
    } catch {
      continue;
    }
  }
  out.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return out;
}

/**
 * The history kept for a house, or null where there is none (a house kept before houses had histories: the window imports its `house.json`). A history that is there and cannot be read (past the
 * cap, or not readable) is an error, never null: null would send the house to be imported again from its older copy, over the history that is there.
 */
export async function readLibraryHistory(libraryRoot: string, id: string): Promise<string | null> {
  const dir = libraryEntryDir(path.resolve(libraryRoot), id);
  const file = historyFileForEntry(dir);
  let stat;
  try {
    stat = await fs.stat(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT" || (err as NodeJS.ErrnoException).code === "ENOTDIR") return null;
    throw new ProjectIoError("not-a-project", "This house's history could not be read.");
  }
  if (!stat.isFile()) throw new ProjectIoError("not-a-project", "This house's history could not be read.");
  if (stat.size > MAX_HISTORY_BYTES) throw new ProjectIoError("too-large", "This house has grown past what Hearth can open here. Its files are untouched.");
  return fs.readFile(file, "utf8");
}

/** The old-format copy of a house (`house.json`), or null where the house has none. Throws where it is there and cannot be read as a house. */
export async function readLibraryCopy(libraryRoot: string, id: string): Promise<HouseModel | null> {
  const dir = libraryEntryDir(path.resolve(libraryRoot), id);
  try {
    return (await readHouseFile(dir)).model;
  } catch (err) {
    if (err instanceof ProjectIoError && err.code === "not-a-project") return null;
    throw err;
  }
}

/**
 * Keep the history of a house beside its file. Written before the house file by the studio, so that the old-format copy is never newer than the history. Only for a house that is in the library
 * (a folder that is not an entry is not given one).
 */
export async function writeLibraryHistory(libraryRoot: string, id: string, text: string): Promise<void> {
  const dir = libraryEntryDir(path.resolve(libraryRoot), id);
  try {
    await fs.stat(houseFileForEntry(dir));
  } catch {
    throw new ProjectIoError("not-a-project", `No house ${id}.`);
  }
  const file = assertInsideRoot(path.resolve(dir), path.join(path.resolve(dir), LIBRARY_HISTORY_FILE));
  await atomicWriteFile(file, text, { maxBytes: MAX_HISTORY_BYTES });
}

export async function readLibraryEntry(
  libraryRoot: string,
  id: string,
): Promise<LibraryEntry | null> {
  const dir = libraryEntryDir(path.resolve(libraryRoot), id);
  try {
    const { model } = await readHouseFile(dir);
    const meta =
      (await readMeta(dir)) ?? buildMeta(id, model, { source: { kind: "migrated" } });
    return { id, name: meta.name || model.name, path: dir, model, meta };
  } catch (err) {
    if (err instanceof ProjectIoError && err.code === "not-a-project") return null;
    throw err;
  }
}

export async function createLibraryEntry(
  libraryRoot: string,
  name: string,
  model: HouseModel,
  kind: "scratch" | "sample" | "imported" | "migrated" = "scratch",
  /** The house's id, where the caller has made one (the house service does); otherwise the library makes one. */
  givenId?: string,
): Promise<LibraryEntry> {
  const cleanName = validateProjectName(name);
  const parsed = parseProjectModel(model);
  const id = givenId === undefined ? createId("house") : validateLibraryId(givenId);
  const dir = libraryEntryDir(path.resolve(libraryRoot), id);
  // A house the caller names is never made over another: its files, meta and conversations are what they were. (An id the library makes itself cannot be taken.)
  const existed = await fs.stat(dir).then(() => true, () => false);
  if (givenId !== undefined && (await fs.stat(houseFileForEntry(dir)).then(() => true, () => false))) throw new Error("There is already a house with that id.");
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const stamped = { ...parsed, id, name: parsed.name?.trim() ? parsed.name : cleanName };
  try {
    await atomicWriteFile(
      houseFileForEntry(dir),
      `${JSON.stringify(stamped, null, 2)}\n`,
    );
    const meta = buildMeta(id, stamped, {
      name: stamped.name,
      source: { kind: kind === "scratch" || kind === "sample" ? "new" : kind === "imported" ? "import" : "migrated" },
    });
    await writeMeta(dir, meta);
    return { id, name: stamped.name, path: dir, model: stamped, meta };
  } catch (err) {
    // only what this call made is taken away again: a folder that was there before (its conversations, say) stays
    if (!existed) await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }
}

export async function saveLibraryHouse(
  libraryRoot: string,
  id: string,
  model: HouseModel,
): Promise<LibraryEntry> {
  const dir = libraryEntryDir(path.resolve(libraryRoot), id);
  const parsed = parseProjectModel(model);
  const stamped: HouseModel = { ...parsed, id, updatedAt: nowIso() };
  await atomicWriteFile(houseFileForEntry(dir), `${JSON.stringify(stamped, null, 2)}\n`);
  const prev = await readMeta(dir);
  const meta = buildMeta(id, stamped, {
    name: stamped.name,
    createdAt: prev?.createdAt ?? nowIso(),
    source: prev?.source,
    migratedFrom: prev?.migratedFrom,
  });
  await writeMeta(dir, meta);
  return { id, name: stamped.name, path: dir, model: stamped, meta };
}

/** What the library lists a house by, kept up to date with the house's history (its name, when it last changed, how much it holds), without touching its old-format copy. */
export async function touchLibraryMeta(libraryRoot: string, id: string, change: { name: string; updatedAt: string; elementCount: number }): Promise<void> {
  const dir = libraryEntryDir(path.resolve(libraryRoot), id);
  let prev = await readMeta(dir);
  if (!prev) {
    // a house kept before there was a meta file beside it: its listing is made from the house itself
    let model: HouseModel;
    try {
      model = (await readHouseFile(dir)).model;
    } catch {
      throw new ProjectIoError("not-a-project", `No house ${id}.`);
    }
    prev = buildMeta(id, model, { source: { kind: "migrated" } });
  }
  await writeMeta(dir, { ...prev, name: change.name, updatedAt: change.updatedAt, elementCount: change.elementCount });
}

/**
 * A house copied under `newId`: the history text and the old-format copy are the ones the house service made for it (the copy is named as the copy is); what else belongs to the house (its
 * conversations) is copied with fresh identities. Null where there is no house `id`.
 */
export async function duplicateLibraryEntryAs(libraryRoot: string, id: string, newId: string, name: string, text: string, model: HouseModel): Promise<LibraryEntry | null> {
  const source = libraryEntryDir(path.resolve(libraryRoot), id);
  try {
    await fs.stat(houseFileForEntry(source));
  } catch {
    return null;
  }
  const copy = await createLibraryEntry(libraryRoot, name, { ...model, name }, "imported", newId);
  await writeLibraryHistory(libraryRoot, copy.id, text);
  const srcThreads = path.join(source, THREADS_DIR_NAME);
  const dstThreads = path.join(copy.path, THREADS_DIR_NAME);
  try {
    await fs.mkdir(path.dirname(dstThreads), { recursive: true, mode: 0o700 });
    await fs.cp(srcThreads, dstThreads, { recursive: true, force: true });
    await rekeyCopiedThreadHistory(dstThreads);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return copy;
    await fs.rm(copy.path, { recursive: true, force: true });
    throw error;
  }
  return copy;
}

/** Keep the visible history while giving a copied house independent chat and provider identities. */
async function rekeyCopiedThreadHistory(threadsDir: string): Promise<void> {
  const files = await fs.readdir(threadsDir);
  const ids = new Map<string, string>();
  const interruptedThreadIds = new Set<string>();
  for (const file of files) {
    if (!file.endsWith(".jsonl")) continue;
    const oldId = file.slice(0, -".jsonl".length);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(oldId)) continue;
    ids.set(oldId, `th_${randomUUID()}`);
  }

  for (const [oldId, newId] of ids) {
    const oldPath = path.join(threadsDir, `${oldId}.jsonl`);
    const newPath = path.join(threadsDir, `${newId}.jsonl`);
    const raw = await fs.readFile(oldPath, "utf8");
    const activeTurns = new Map<string, number>();
    let nextSeq = 0;
    const lines = raw.split("\n").map((line, lineIndex) => {
      if (!line) return line;
      try {
        const value = JSON.parse(line) as unknown;
        if (!value || typeof value !== "object" || Array.isArray(value)) return line;
        const row = value as Record<string, unknown>;
        if (typeof row.seq === "number") nextSeq = Math.max(nextSeq, row.seq);
        else nextSeq = Math.max(nextSeq, lineIndex + 1);
        const event = row.event;
        let typedEvent: Record<string, unknown> | undefined;
        if (event && typeof event === "object" && !Array.isArray(event)) {
          typedEvent = event as Record<string, unknown>;
          if (typedEvent.threadId === oldId) {
            typedEvent.threadId = newId;
            if (typedEvent.type === "thread.started") {
              typedEvent.providerThread = { provider: "codex", id: "" };
              delete typedEvent.codexThreadId;
            }
          }
        } else if (row.threadId === oldId) {
          row.threadId = newId;
          if (row.type === "thread.started") {
            row.providerThread = { provider: "codex", id: "" };
            delete row.codexThreadId;
          }
          typedEvent = row;
        } else if (typeof row.type === "string") {
          typedEvent = row;
        }
        if (typedEvent?.threadId === newId && typeof typedEvent.turnId === "string") {
          if (typedEvent.type === "turn.started") {
            activeTurns.set(
              typedEvent.turnId,
              typeof typedEvent.atMs === "number" ? typedEvent.atMs : Date.now(),
            );
          } else if (typedEvent.type === "turn.completed" || typedEvent.type === "turn.discarded") {
            activeTurns.delete(typedEvent.turnId);
          }
        }
        return JSON.stringify(value);
      } catch {
        return line;
      }
    });
    const interruptedAt = Date.now();
    const interruptedEvents = [...activeTurns].map(([turnId, startedAt]) => ({
      seq: ++nextSeq,
      event: {
        type: "turn.completed",
        threadId: newId,
        turnId,
        status: "interrupted",
        durationMs: Math.max(0, interruptedAt - startedAt),
      },
    }));
    if (interruptedEvents.length > 0) interruptedThreadIds.add(oldId);
    let contents = lines.join("\n");
    if (interruptedEvents.length > 0) {
      if (contents && !contents.endsWith("\n")) contents += "\n";
      contents += `${interruptedEvents.map((row) => JSON.stringify(row)).join("\n")}\n`;
    }
    await fs.writeFile(newPath, contents, "utf8");
    await fs.rm(oldPath, { force: true });
  }

  const indexPath = path.join(threadsDir, "index.json");
  const indexRaw = await fs.readFile(indexPath, "utf8").catch(() => null);
  if (indexRaw === null) return;
  try {
    const parsed = JSON.parse(indexRaw) as unknown;
    if (!Array.isArray(parsed)) return;
    const index = parsed.map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
      const row = entry as Record<string, unknown>;
      const oldId = typeof row.threadId === "string" ? row.threadId : "";
      const newId = ids.get(oldId);
      return newId
        ? {
            ...row,
            threadId: newId,
            providerThread: null,
            codexThreadId: "",
            ...(interruptedThreadIds.has(oldId) ? { lastStatus: "interrupted" } : {}),
          }
        : row;
    });
    await fs.writeFile(indexPath, `${JSON.stringify(index)}\n`, "utf8");
  } catch {
    /* A malformed optional index is rebuilt from the remapped log rows. */
  }
}

export async function deleteLibraryEntry(libraryRoot: string, id: string): Promise<void> {
  const dir = libraryEntryDir(path.resolve(libraryRoot), id);
  await fs.rm(dir, { recursive: true, force: true });
}

async function importModelToLibrary(
  libraryRoot: string,
  data: unknown,
  filename?: string,
  /** The history file that came with the house, if one did. */
  history?: unknown,
): Promise<LibraryEntry> {
  const parsed = parseProjectModel(data);
  const entry = await createLibraryEntry(libraryRoot, parsed.name || "Imported house", parsed, "imported");
  // The history that came with the house is brought in with it, if it derives the house it came with (anything else is a house brought in the old way, imported at its first open).
  if (typeof history === "string" && history.length > 0) {
    const { historyForImport } = await import("@hearth/model/files");
    const text = historyForImport(parsed, history, entry.id);
    if (text) await writeLibraryHistory(libraryRoot, entry.id, text).catch(() => undefined);
  }
  // Record the pristine import point without touching the source file.
  const meta: LibraryMeta = {
    ...entry.meta,
    source: { kind: "import", filename, importedAt: nowIso() },
  };
  await writeMeta(entry.path, meta);
  return { ...entry, meta };
}

export async function importPayloadToLibrary(
  libraryRoot: string,
  data: unknown,
  filename?: string,
): Promise<{ entries: LibraryEntry[]; opened: LibraryEntry }> {
  const parsed = parseLibraryImport(data);
  if (!parsed.ok) throw new ProjectIoError("invalid-model", parsed.message);
  const entries: LibraryEntry[] = [];
  for (const house of parsed.houses) {
    entries.push(await importModelToLibrary(libraryRoot, house.model, filename, house.history));
  }
  return { entries, opened: entries[0]! };
}

/** Map of legacy folder path → library id, from `meta.migratedFrom`. */
export async function mapMigratedSources(libraryRoot: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const root = path.resolve(libraryRoot);
  let listed;
  try {
    listed = await listLibrary(root);
  } catch {
    return out;
  }
  for (const row of listed) {
    try {
      const meta = await readMeta(libraryEntryDir(root, row.id));
      if (meta?.migratedFrom) out.set(path.resolve(meta.migratedFrom), row.id);
    } catch {
      /* ignore */
    }
  }
  return out;
}

/** Find the library copy adopted from a legacy folder, if migration ran. */
async function findLibraryEntryBySource(
  libraryRoot: string,
  folderPath: string,
): Promise<LibraryEntry | null> {
  const sources = await mapMigratedSources(libraryRoot);
  const id = sources.get(path.resolve(folderPath));
  if (!id) return null;
  return readLibraryEntry(libraryRoot, id);
}

/** Adopt a legacy folder into the library: return the existing copy or migrate now. */
export async function adoptFolderToLibrary(
  libraryRoot: string,
  folderPath: string,
): Promise<LibraryEntry | null> {
  const existing = await findLibraryEntryBySource(libraryRoot, folderPath);
  if (existing) return existing;
  return migrateFolderToLibrary(libraryRoot, folderPath);
}

/** One-time copy-in from a user folder. Never deletes the source folder. */
export async function migrateFolderToLibrary(
  libraryRoot: string,
  folderPath: string,
): Promise<LibraryEntry | null> {
  let record;
  try {
    record = await readProjectDir(folderPath);
  } catch {
    return null;
  }
  const entry = await createLibraryEntry(libraryRoot, record.model.name, record.model, "migrated");
  const meta: LibraryMeta = { ...entry.meta, migratedFrom: path.resolve(folderPath) };
  await writeMeta(entry.path, meta);
  const srcThreads = path.join(path.resolve(folderPath), ".hearth", "threads");
  const dstThreads = path.join(entry.path, THREADS_DIR_NAME);
  try {
    await fs.mkdir(path.dirname(dstThreads), { recursive: true, mode: 0o700 });
    await fs.cp(srcThreads, dstThreads, { recursive: true, force: true });
  } catch {
    /* no threads */
  }
  return { ...entry, meta };
}

export async function appendExportLog(
  libraryRoot: string,
  id: string,
  line: string,
): Promise<void> {
  const dir = libraryEntryDir(path.resolve(libraryRoot), id);
  const file = assertInsideRoot(dir, path.join(dir, LIBRARY_EXPORTS_LOG));
  await enqueueFileWrite(file, async () => {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await fs.appendFile(file, `${new Date().toISOString()} ${line}\n`, "utf8");
  });
}

/**
 * A house as it is shared or backed up: the house in the old format, and the history that is the house beside it (`hearthHistory`), when there is one and it derives that house. `given` is the history
 * of the revision the studio has open, when it has one (it is newer than the file by the autosave delay); otherwise the file's. The old format is what every reader of a house reads; the key beside it is
 * ignored by any reader that does not know it.
 */
export async function historyToTravel(libraryRoot: string, id: string, model: HouseModel, given?: unknown): Promise<string | undefined> {
  const text = typeof given === "string" && given.length > 0 ? given : await readLibraryHistory(libraryRoot, id);
  if (!text) return undefined;
  const { historyForImport } = await import("@hearth/model/files");
  return historyForImport(model, text, id) ?? undefined;
}
