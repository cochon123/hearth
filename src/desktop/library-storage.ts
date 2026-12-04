/**
 * The house service's storage port on the library folder: the desktop app's (`<userData>/library`) and the daemon's (`<state folder>/library`) are the same code on a different root. A house is a
 * folder: its history (`house.history.json`), the old-format copy beside it (`house.json`), its meta, and its conversations. The history is the house; the copy is for what
 * outside the studio still reads (the command line, a shared or backed up file).
 */
import type { HouseModel } from "@/core/model/types";
import type { HouseSummary } from "@/service/protocol";
import type { HouseMeta, HouseStorage } from "@/service/storage";
import {
  createLibraryEntry,
  deleteLibraryEntry,
  duplicateLibraryEntryAs,
  libraryEntryDir,
  listLibrary,
  readLibraryCopy,
  readLibraryHistory,
  saveLibraryHouse,
  touchLibraryMeta,
  writeLibraryHistory,
} from "./library";

export interface LibraryStorageOptions {
  /** Waited for before anything is read from the library (the desktop app adopts legacy project folders first). */
  ready?: () => Promise<void>;
  /** Where a deleted house goes (the system's trash); where it fails, or there is none, the house's folder is deleted. */
  trash?: (dir: string) => Promise<void>;
}

export class LibraryStorage implements HouseStorage {
  constructor(private readonly root: string, private readonly options: LibraryStorageOptions = {}) {}

  async list(): Promise<HouseSummary[]> {
    await this.options.ready?.();
    return (await listLibrary(this.root)).map((row) => ({ id: row.id, name: row.name, updatedAtMs: row.updatedAtMs, bytes: row.bytes }));
  }

  async readHistory(id: string): Promise<string | null> {
    await this.options.ready?.();
    return readLibraryHistory(this.root, id);
  }

  async readCopy(id: string): Promise<HouseModel | null> {
    await this.options.ready?.();
    return readLibraryCopy(this.root, id);
  }

  // (one process owns a library folder, so there is no other service to check the tip against)
  async writeHistory(id: string, text: string, meta: HouseMeta): Promise<void> {
    await writeLibraryHistory(this.root, id, text);
    await touchLibraryMeta(this.root, id, meta);
  }

  async create(id: string, name: string, text: string, copy: HouseModel, origin: Parameters<typeof createLibraryEntry>[3]): Promise<HouseSummary> {
    const entry = await createLibraryEntry(this.root, name, copy, origin, id);
    await writeLibraryHistory(this.root, entry.id, text);
    return { id: entry.id, name: entry.name, updatedAtMs: Date.parse(entry.meta.updatedAt) || Date.now(), bytes: text.length };
  }

  async writeCopy(id: string, copy: HouseModel): Promise<void> {
    await saveLibraryHouse(this.root, id, copy);
  }

  async duplicate(id: string, newId: string, name: string, text: string, copy: HouseModel): Promise<HouseSummary | null> {
    const made = await duplicateLibraryEntryAs(this.root, id, newId, name, text, copy);
    return made ? { id: made.id, name: made.name, updatedAtMs: Date.parse(made.meta.updatedAt) || Date.now(), bytes: text.length } : null;
  }

  async remove(id: string): Promise<void> {
    if (this.options.trash) {
      try {
        await this.options.trash(libraryEntryDir(this.root, id));
        return;
      } catch {
        /* no trash here: the folder is deleted */
      }
    }
    await deleteLibraryEntry(this.root, id);
  }
}
