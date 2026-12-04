/**
 * The desktop app's houses on disk: the library under the app's data folder, the recent list, which paths a window may name, and the one open house. Everything here is a question of files and paths and
 * needs no window and no Electron, so it can be run and tested alone; `main.ts` gives it the app's data folder, and `ipc-houses.ts` lets the studio ask it.
 *
 * A path the studio names is a request, not a fact: it is let through only if it is the open house, a library entry, or a recent house that still has a house in it.
 */
import fs from "node:fs";
import path from "node:path";
import {
  houseFileForDir,
  readProjectDir,
  sameResolvedPath,
} from "../src/desktop/project-io";
import {
  adoptFolderToLibrary,
  libraryRootFor,
  listLibrary,
  mapMigratedSources,
  migrateFolderToLibrary,
  readLibraryEntry,
} from "../src/desktop/library";
import type { ProjectSession } from "../src/desktop/project-session";
import type { HouseModel } from "../packages/engine/src/core/model/types";
import {
  readRecentProjectPath,
  readRecentProjects,
  rememberRecentProject,
  writeRecentProjectPath,
  writeRecentProjects,
} from "../src/desktop/recent-project";

const LIBRARY_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

export function fileSlug(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "house";
}

export function toBridgeProject(entry: {
  id: string;
  name: string;
  path: string;
  model: HouseModel;
}): { id: string; name: string; path: string; model: HouseModel } {
  return { id: entry.id, name: entry.name, path: entry.path, model: entry.model };
}

export class HouseLibrary {
  private readonly ioTails = new Map<string, Promise<void>>();
  private legacyMigration: Promise<void> | undefined;

  constructor(private readonly options: { userData: () => string; session: ProjectSession }) {}

  userData(): string {
    return this.options.userData();
  }

  /** The folder the library lives in. */
  root(): string {
    return libraryRootFor(this.options.userData());
  }

  /** The open house, or an error in words where there is none. */
  requireOpenProjectPath(): string {
    const projectPath = this.options.session.current?.path;
    if (!projectPath) {
      throw new Error("No project is open.");
    }
    return projectPath;
  }

  /** The open house is remembered in the recent list (and the list is written as it is where none is open). */
  persistRecent(): void {
    const userData = this.options.userData();
    const current = this.options.session.current;
    if (!current) {
      const stored = readRecentProjects(userData);
      writeRecentProjects(userData, { recents: stored.recents, activePath: stored.activePath });
      return;
    }
    writeRecentProjects(
      userData,
      rememberRecentProject(readRecentProjects(userData), {
        name: current.name,
        path: current.path,
      }),
    );
  }

  /** The house is the open one, and is remembered. */
  async makeCurrent(project: { name: string; path: string; model: HouseModel }): Promise<void> {
    await this.options.session.replaceCurrent({ name: project.name, path: project.path, model: project.model });
    this.persistRecent();
  }

  private recentPathKnown(projectPath: string): boolean {
    const resolved = path.resolve(projectPath);
    const current = this.options.session.current;
    if (current && sameResolvedPath(current.path, resolved)) return true;
    if (this.isEntryPath(resolved)) return true;
    return readRecentProjects(this.options.userData()).recents.some((row) => sameResolvedPath(row.path, resolved));
  }

  private projectPathHasHouse(resolved: string): boolean {
    const root = path.resolve(this.root());
    if (resolved === root || resolved.startsWith(root + path.sep)) return this.isEntryPath(resolved);
    try {
      if (fs.statSync(houseFileForDir(resolved)).isFile()) return true;
    } catch {
      // Fall through to the alternate legacy house filename used by readProjectDir.
    }
    try {
      const alternate = fs
        .readdirSync(resolved)
        .find((entry) => entry.endsWith(".hearth.json") && !entry.startsWith("."));
      return alternate !== undefined && fs.statSync(path.join(resolved, alternate)).isFile();
    } catch {
      return false;
    }
  }

  /** True for `<userData>/library/<id>` dirs holding a house. */
  private isEntryPath(resolved: string): boolean {
    const root = path.resolve(this.root());
    if (resolved !== root && !resolved.startsWith(root + path.sep)) return false;
    if (!LIBRARY_ID.test(path.basename(resolved))) return false;
    try {
      return fs.existsSync(path.join(resolved, "house.json"));
    } catch {
      return false;
    }
  }

  recentPathAllowed(projectPath: string): boolean {
    const resolved = path.resolve(projectPath);
    return this.recentPathKnown(resolved) && this.projectPathHasHouse(resolved);
  }

  requireAllowedRecentPath(projectPath: string): string {
    if (!this.recentPathAllowed(projectPath)) {
      throw new Error("The house for this conversation is no longer available.");
    }
    return path.resolve(projectPath);
  }

  /** A path the studio may read, or null where it is known but has no house in it any more. Unknown paths are refused. */
  resolveReadableRecentPath(projectPath: string): string | null {
    const resolved = path.resolve(projectPath);
    if (!this.recentPathKnown(resolved)) {
      throw new Error("The house for this conversation is no longer available.");
    }
    return this.projectPathHasHouse(resolved) ? resolved : null;
  }

  /** Whether an id names a house the studio may open: the open one, or one in the library. */
  idAllowed(id: string): boolean {
    if (!LIBRARY_ID.test(id)) return false;
    const current = this.options.session.current;
    if (current) {
      try {
        if (path.basename(current.path) === id) return true;
      } catch {
        /* ignore */
      }
    }
    try {
      return fs.existsSync(path.join(this.root(), id, "house.json"));
    } catch {
      return false;
    }
  }

  /** One thing at a time on a house's folder: what is asked while another is being done waits for it, and one that fails does not stop the next. */
  async withIoLock<T>(projectPath: string, operation: () => Promise<T>): Promise<T> {
    const key = path.resolve(projectPath);
    const previous = this.ioTails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const tail = previous.catch(() => undefined).then(() => gate);
    this.ioTails.set(key, tail);
    await previous.catch(() => undefined);
    try {
      return await operation();
    } finally {
      release();
      if (this.ioTails.get(key) === tail) this.ioTails.delete(key);
    }
  }

  /** One-time copy-in from legacy folders. Never deletes user folders. */
  private async migrateLegacyFolders(): Promise<void> {
    try {
      const stored = readRecentProjects(this.options.userData());
      const candidates = new Map<string, string>();
      for (const row of stored.recents) candidates.set(path.resolve(row.path), row.path);
      if (stored.activePath) candidates.set(path.resolve(stored.activePath), stored.activePath);
      if (candidates.size === 0) return;
      const knownSources = await mapMigratedSources(this.root()).catch(
        () => new Map<string, string>(),
      );
      for (const [, original] of candidates) {
        const resolved = path.resolve(original);
        if (knownSources.has(resolved)) continue;
        // Only migrate folders that look like legacy projects, not library entries.
        if (resolved.startsWith(path.resolve(this.root()) + path.sep)) continue;
        try {
          const migrated = await migrateFolderToLibrary(this.root(), resolved);
          if (migrated) knownSources.set(resolved, migrated.id);
        } catch {
          continue;
        }
      }
    } catch {
      /* best-effort */
    }
  }

  /** The copy-in happens once in a run, whoever asks first. */
  migrateLegacyFoldersOnce(): Promise<void> {
    return this.legacyMigration ??= this.migrateLegacyFolders();
  }

  /** The house the app was last on is the open one again: a library entry as it was, a legacy folder through its library copy, or (where none can be read) no house. */
  async restore(): Promise<void> {
    const { session } = this.options;
    const userData = this.options.userData();
    const stored = readRecentProjectPath(userData);
    if (!stored) {
      // No active path: open the most recent library entry so returning users land home.
      try {
        const listed = await listLibrary(this.root());
        if (listed[0]) {
          const entry = await readLibraryEntry(this.root(), listed[0].id);
          if (entry) await session.replaceCurrent({ name: entry.name, path: entry.path, model: entry.model });
        }
      } catch {
        /* ignore */
      }
      return;
    }
    const resolved = path.resolve(stored);
    // Library entry restore (id-keyed, survives renames because path is app-owned).
    if (resolved.startsWith(path.resolve(this.root()) + path.sep)) {
      const id = path.basename(resolved);
      try {
        const entry = await readLibraryEntry(this.root(), id);
        if (entry) {
          await session.replaceCurrent({ name: entry.name, path: entry.path, model: entry.model });
          return;
        }
      } catch {
        /* fall through to legacy */
      }
    }
    // Legacy folder restore: adopt the library copy and open that. The working
    // copy lives in the library from here on; the folder is never written again.
    if (!resolved.startsWith(path.resolve(this.root()) + path.sep)) {
      try {
        const adopted = await adoptFolderToLibrary(this.root(), resolved);
        if (adopted) {
          await session.replaceCurrent({
            name: adopted.name,
            path: adopted.path,
            model: adopted.model,
          });
          writeRecentProjectPath(userData, adopted.path);
          return;
        }
      } catch {
        /* fall through to legacy read */
      }
    }
    try {
      const record = await readProjectDir(stored);
      await session.replaceCurrent(record);
    } catch {
      writeRecentProjectPath(userData, null);
      await session.replaceCurrent(null);
    }
  }
}
