/**
 * What the studio may ask of the desktop app about its houses and the conversations kept with them: create, open, switch, import, export, back up, delete, and each conversation's saved log. Every handler first checks
 * who is asking (`assertSender`) and then what is named (`HouseLibrary` says which paths and ids the studio may use). The files and paths are `house-library.ts`'s; this is the door.
 */
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { HEARTH_IPC } from "../src/desktop/ipc";
import {
  MAX_HOUSE_BYTES,
  createProjectDir,
  deleteThreadLog,
  listThreads,
  openProjectDir,
  parseProjectModel,
  readProjectDir,
  readThreadLog,
  saveThreadLog,
  sameResolvedPath,
  serializeHouseCopy,
  validateProjectName,
} from "../src/desktop/project-io";
import {
  adoptFolderToLibrary,
  appendExportLog,
  deleteLibraryEntry,
  importPayloadToLibrary,
  libraryEntryDir,
  listLibrary,
  mapMigratedSources,
  migrateFolderToLibrary,
  readLibraryEntry,
  historyToTravel,
} from "../src/desktop/library";
import { readRecentProjects } from "../src/desktop/recent-project";
import type { ProjectSession } from "../src/desktop/project-session";
import type { HouseService } from "../src/service/house-service";
import { remoteSendHouse } from "../src/delivery/send";
import { renderPrintPdf } from "./print";
import { fileSlug, toBridgeProject, type HouseLibrary } from "./house-library";

export interface HouseIpcContext {
  library: HouseLibrary;
  session: ProjectSession;
  /** The studio's window, or null where it is not open. */
  window(): BrowserWindow | null;
  /** Throws unless the event comes from the studio's own page. */
  assertSender(event: IpcMainInvokeEvent | IpcMainEvent): void;
  /** The houses the house service holds, once it is up. */
  houses(): HouseService | undefined;
}

function electronPicker(win: BrowserWindow) {
  return {
    async pickDirectory(opts: { title: string; defaultPath?: string }): Promise<string | null> {
      const result = await dialog.showOpenDialog(win, {
        title: opts.title,
        defaultPath: opts.defaultPath,
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled || !result.filePaths[0]) return null;
      return result.filePaths[0];
    },
  };
}

export function registerHouseIpc(ctx: HouseIpcContext): void {
  const { library, session } = ctx;
  ipcMain.handle(HEARTH_IPC.createProject, async (event, payload: { name?: string; model?: unknown }) => {
    ctx.assertSender(event);
    const win = ctx.window();
    if (!win) return null;
    await session.flush();
    const name = validateProjectName(String(payload?.name ?? ""));
    const model = parseProjectModel(payload?.model);
    const created = await createProjectDir(electronPicker(win), name, model);
    if (created) {
      await session.flush();
      await session.replaceCurrent(created);
      library.persistRecent();
    }
    return created;
  });

  ipcMain.handle(HEARTH_IPC.openProject, async (event) => {
    ctx.assertSender(event);
    const win = ctx.window();
    if (!win) return null;
    await session.flush();
    const opened = await openProjectDir(electronPicker(win));
    if (opened) {
      await session.flush();
      await session.replaceCurrent(opened);
      library.persistRecent();
    }
    return opened;
  });

  ipcMain.handle(HEARTH_IPC.switchProject, async (event, payload: { path?: string }) => {
    ctx.assertSender(event);
    const requested = typeof payload?.path === "string" ? payload.path : "";
    if (!requested || !path.isAbsolute(requested) || !library.recentPathAllowed(requested)) return null;
    await session.flush();
    const resolved = path.resolve(requested);
    // Legacy folder rows adopt their library copy so the working copy is
    // always id-keyed. Library entries open directly.
    if (!resolved.startsWith(path.resolve(library.root()) + path.sep)) {
      try {
        const adopted = await adoptFolderToLibrary(library.root(), resolved);
        if (adopted) {
          await library.makeCurrent(adopted);
          return { name: adopted.name, path: adopted.path, model: adopted.model, id: adopted.id };
        }
      } catch {
        /* fall through to legacy read */
      }
    }
    try {
      const opened = await readProjectDir(requested);
      await session.replaceCurrent(opened);
      library.persistRecent();
      return opened;
    } catch {
      return null;
    }
  });

  ipcMain.handle(HEARTH_IPC.listRecentProjects, async (event) => {
    ctx.assertSender(event);
    library.persistRecent();
    return readRecentProjects(library.userData()).recents;
  });

  ipcMain.handle(HEARTH_IPC.getProject, async (event) => {
    ctx.assertSender(event);
    const current = await session.get();
    if (!current) return null;
    const id = path.basename(current.path);
    return { ...current, id: /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id) ? id : current.model.id };
  });

  ipcMain.handle(HEARTH_IPC.openLibraryEntry, async (event, payload: { id?: string }) => {
    ctx.assertSender(event);
    const id = String(payload?.id ?? "");
    if (!library.idAllowed(id)) return null;
    await session.flush();
    const entry = await readLibraryEntry(library.root(), id);
    if (!entry) return null;
    await library.makeCurrent(entry);
    return toBridgeProject(entry);
  });

  ipcMain.handle(HEARTH_IPC.deleteLibraryEntry, async (event, payload: { id?: string }) => {
    ctx.assertSender(event);
    const id = String(payload?.id ?? "");
    if (!library.idAllowed(id)) return;
    // (the house service has usually trashed the folder by now, so it is the id's folder that is asked about, not what is read from it: a house that is already gone is still the open one)
    const entryPath = libraryEntryDir(library.root(), id);
    await session.flush();
    const current = await session.get();
    if (current && sameResolvedPath(current.path, entryPath)) {
      await session.replaceCurrent(null);
    }
    await library.withIoLock(entryPath, async () => {
      try {
        // Prefer OS trash; fall back to delete when unavailable.
        await shell.trashItem(entryPath);
      } catch {
        await deleteLibraryEntry(library.root(), id);
      }
    });
    library.persistRecent();
  });

  ipcMain.handle(HEARTH_IPC.importFile, async (event) => {
    ctx.assertSender(event);
    const win = ctx.window();
    if (!win) return null;
    await session.flush();
    const picked = await dialog.showOpenDialog(win, {
      title: "Bring a house into Hearth",
      properties: ["openFile"],
      filters: [{ name: "Hearth house", extensions: ["json"] }],
    });
    if (picked.canceled || !picked.filePaths[0]) return null;
    const file = picked.filePaths[0]!;
    const stat = await fs.promises.stat(file);
    if (stat.size > MAX_HOUSE_BYTES * 24) throw new Error("That copy is too large to bring in.");
    const raw = await fs.promises.readFile(file, "utf8");
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new Error("That house copy is not valid. Plans and sheets can't be reopened for editing.");
    }
    const imported = await importPayloadToLibrary(library.root(), json, path.basename(file));
    await library.makeCurrent(imported.opened);
    return { ...toBridgeProject(imported.opened), importedCount: imported.entries.length };
  });

  ipcMain.handle(
    HEARTH_IPC.exportFile,
    async (event, payload: { id?: string; format?: string; model?: unknown; history?: unknown }) => {
      ctx.assertSender(event);
      const win = ctx.window();
      if (!win) return;
      const id = String(payload?.id ?? "");
      const format = String(payload?.format ?? "hearth");
      if (!library.idAllowed(id)) throw new Error("That house is not in the library.");
      const entry = await readLibraryEntry(library.root(), id);
      if (!entry) throw new Error("That house is not in the library.");
      const model = payload.model === undefined ? entry.model : parseProjectModel(payload.model);
      if (model.id !== entry.model.id) throw new Error("That version belongs to another house.");
      const slug = fileSlug(model.name);
      const date = new Date().toISOString().slice(0, 10);
      if (format === "hearth") {
        const picked = await dialog.showSaveDialog(win, {
          title: "Share a Hearth copy",
          defaultPath: `${slug}-${date}.hearth.json`,
          filters: [{ name: "Hearth house", extensions: ["json"] }],
        });
        if (picked.canceled || !picked.filePath) return;
        // A house on a history is shared with it: the person who opens the copy gets every edit and the undo.
        const history = await historyToTravel(library.root(), id, model, payload.history);
        await fs.promises.writeFile(picked.filePath, serializeHouseCopy(model, history), "utf8");
        await appendExportLog(library.root(), id, `hearth ${path.basename(picked.filePath)}`);
        return;
      }
      if (format === "freecad" || format === "revit") {
        const picked = await dialog.showSaveDialog(win, {
          title: format === "freecad" ? "Send to FreeCAD (IFC4)" : "Send to Revit (IFC2x3)",
          defaultPath: `${slug}-${date}.ifc`,
          filters: [{ name: "IFC", extensions: ["ifc"] }],
        });
        if (picked.canceled || !picked.filePath) return;
        const result = await remoteSendHouse(model, format);
        await fs.promises.writeFile(picked.filePath, result.body, "utf8");
        await appendExportLog(library.root(), id, `${format} ${path.basename(picked.filePath)}`);
        return;
      }
      throw new Error("Plans and sheets export from the studio. Use Export plan / build sheet there.");
    },
  );

  ipcMain.handle(
    HEARTH_IPC.exportPrintPdf,
    async (event, payload?: { model?: unknown; editor?: unknown; document?: unknown }) => {
      ctx.assertSender(event);
      const win = ctx.window();
      if (!win || win.isDestroyed()) return null;
      const parsedModel = parseProjectModel(payload?.model);
      const slug = fileSlug(parsedModel.name);
      const date = new Date().toISOString().slice(0, 10);
      const picked = await dialog.showSaveDialog(win, {
        title: "Save sheet set as PDF",
        defaultPath: path.join(app.getPath("downloads"), `${slug}-sheet-set-${date}.pdf`),
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      if (picked.canceled || !picked.filePath) return null;
      const filePath = picked.filePath.toLowerCase().endsWith(".pdf") ? picked.filePath : `${picked.filePath}.pdf`;
      const fileName = path.basename(filePath);
      const pdf = await renderPrintPdf(parsedModel, payload?.editor, payload?.document);
      await fs.promises.writeFile(filePath, pdf);
      if (library.idAllowed(parsedModel.id)) {
        await appendExportLog(library.root(), parsedModel.id, `pdf ${fileName}`);
      }
      return { fileName };
    },
  );

  ipcMain.handle(HEARTH_IPC.backupLibrary, async (event) => {
    ctx.assertSender(event);
    const win = ctx.window();
    if (!win) return null;
    const picked = await dialog.showSaveDialog(win, {
      title: "Back up houses",
      defaultPath: `hearth-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: "Hearth backup", extensions: ["json"] }],
    });
    if (picked.canceled || !picked.filePath) return null;
    // what the windows changed is written first (the house service holds it a moment before it is on disk), and a backup that could not be written whole says so
    await ctx.houses()?.flush();
    const listed = await listLibrary(library.root());
    const entries: Array<{ id: string; model: unknown; meta: unknown; history?: string }> = [];
    for (const row of listed) {
      const entry = await readLibraryEntry(library.root(), row.id);
      if (entry) entries.push({ id: entry.id, model: entry.model, meta: entry.meta, history: await historyToTravel(library.root(), entry.id, entry.model) });
    }
    await fs.promises.writeFile(
      picked.filePath,
      `${JSON.stringify({ v: 1, exportedAt: new Date().toISOString(), entries }, null, 2)}\n`,
      "utf8",
    );
    return picked.filePath;
  });

  ipcMain.handle(
    HEARTH_IPC.saveThreadLog,
    async (event, payload: { threadId?: string; lines?: unknown[]; options?: { projectPath?: string } }) => {
      ctx.assertSender(event);
      const requested = payload?.options?.projectPath;
      const projectDir =
        typeof requested === "string" && requested.trim()
          ? library.requireAllowedRecentPath(requested)
          : library.requireOpenProjectPath();
      await library.withIoLock(projectDir, async () => {
        const livePath = library.requireAllowedRecentPath(projectDir);
        await saveThreadLog(livePath, String(payload?.threadId ?? ""), payload?.lines ?? []);
      });
    },
  );

  ipcMain.handle(HEARTH_IPC.listThreads, async (event) => {
    ctx.assertSender(event);
    if (!session.current?.path) return [];
    return listThreads(session.current.path);
  });

  ipcMain.handle(HEARTH_IPC.listRecentThreads, async (event) => {
    ctx.assertSender(event);
    await library.migrateLegacyFoldersOnce();
    library.persistRecent();
    const recents = readRecentProjects(library.userData()).recents;
    const sources = await mapMigratedSources(library.root()).catch(() => new Map<string, string>());
    const out: Array<{
      threadId: string;
      updatedAtMs: number;
      bytes: number;
      projectId: string;
      projectPath: string;
      projectName: string;
    }> = [];
    const seenDirs = new Set<string>();
    for (const recent of recents) {
      const resolved = path.resolve(recent.path);
      // Resolve every row to its library working copy: entry dirs open
      // directly, legacy folders resolve to their adopted copy. Rows with no
      // copy (unreadable, never migrated) are skipped so the sidebar never
      // shows conversations that can't be opened.
      let id: string | null = null;
      let dir: string | null = null;
      let name = recent.name;
      if (resolved.startsWith(path.resolve(library.root()) + path.sep)) {
        id = path.basename(resolved);
        if (!library.idAllowed(id)) continue;
        dir = libraryEntryDir(library.root(), id);
        try {
          const entry = await readLibraryEntry(library.root(), id);
          if (!entry) continue;
          name = entry.name;
        } catch {
          continue;
        }
      } else {
        const known = sources.get(resolved);
        if (known && library.idAllowed(known)) {
          id = known;
        } else {
          try {
            const adopted = await migrateFolderToLibrary(library.root(), resolved);
            if (!adopted) continue;
            id = adopted.id;
            sources.set(resolved, adopted.id);
          } catch {
            continue;
          }
        }
        dir = libraryEntryDir(library.root(), id);
        try {
          const entry = await readLibraryEntry(library.root(), id);
          if (entry) name = entry.name;
        } catch {
          continue;
        }
      }
      if (seenDirs.has(dir)) continue;
      seenDirs.add(dir);
      try {
        const listed = await listThreads(dir);
        for (const row of listed) {
          out.push({
            ...row,
            projectId: id,
            projectPath: dir,
            projectName: name,
          });
        }
      } catch {
        continue;
      }
    }
    out.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    return out;
  });

  ipcMain.handle(
    HEARTH_IPC.readThreadLog,
    async (
      event,
      payload: { threadId?: string; options?: { beforeSeq?: number; afterSeq?: number; limit?: number; projectPath?: string } },
    ) => {
      ctx.assertSender(event);
      const requested = payload?.options?.projectPath;
      let projectDir: string;
      if (typeof requested === "string" && requested.trim()) {
        const readablePath = library.resolveReadableRecentPath(requested);
        if (!readablePath) return [];
        projectDir = readablePath;
      } else {
        projectDir = library.requireOpenProjectPath();
      }
      return readThreadLog(projectDir, String(payload?.threadId ?? ""), {
        beforeSeq: payload?.options?.beforeSeq,
        afterSeq: payload?.options?.afterSeq,
        limit: payload?.options?.limit,
      });
    },
  );

  ipcMain.handle(
    HEARTH_IPC.deleteThreadLog,
    async (event, payload: { threadId?: string; options?: { projectPath?: string; projectId?: string } }) => {
      ctx.assertSender(event);
      const requestedPath = payload?.options?.projectPath;
      const requestedId = payload?.options?.projectId;
      let projectDir: string;
      if (typeof requestedPath === "string" && requestedPath.trim()) {
        projectDir = library.requireAllowedRecentPath(requestedPath);
      } else if (typeof requestedId === "string" && library.idAllowed(requestedId)) {
        projectDir = libraryEntryDir(library.root(), requestedId);
      } else {
        projectDir = library.requireOpenProjectPath();
      }
      return deleteThreadLog(projectDir, String(payload?.threadId ?? ""));
    },
  );
}
