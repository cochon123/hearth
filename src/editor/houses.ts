"use client";

/**
 * The studio's library, whatever host the house service is on: the same calls for the desktop app, a browser paired to a daemon and a browser on its own. A house comes out of the service as a
 * history (`Live`) and is tracked by this window's replica (`house-sync.ts`), so what the person does to it afterwards goes back to the service by itself.
 */
import { createId } from "@/core/ids";
import { parseLibraryImport } from "@/library/import";
import type { HouseModel } from "@/core/model/types";
import type { HouseFile, HouseOrigin, HouseSummary } from "@/service/protocol";
import { adoptOld, loadLiveText, loadLiveParts, renameOnLive, revisionOf, saveLiveText, unsentEntries, type Live } from "./live-session";
import { getHouseLink } from "./house-link";
import { houseSync } from "./store";
import { forgetEditorPrefs } from "./editor-prefs";

const link = () => getHouseLink();

export type { HouseSummary };

export { rememberHouse, rememberedHouseId } from "./last-house";

/** Everything this window has changed has reached the service (the old-format copy included): for what must read the library from outside (a backup, the app closing). */
export function flushHouses(): Promise<void> {
  return houseSync.flushAll();
}

export function listHouses(): Promise<HouseSummary[]> {
  return link().request("list", {});
}

/** Which host keeps the houses: for the studio to say where a house is saved. */
export async function houseHost(): Promise<"desktop" | "daemon" | "browser"> {
  return (await link().host()).host;
}

/**
 * What the service keeps of a house, as a file; null where there is no such house. A house kept before houses had histories (a folder holding only its old-format copy) is imported once, here,
 * through the importer, and given the history it gets from then on; the old copy is left exactly as it was. A house the importer will not take is an error in plain words, never a house that is
 * not there: it stays in the library, and what is kept of it stays where it is.
 */
async function storedFile(id: string): Promise<HouseFile | null> {
  const file = await link().request("open", { id });
  if (file) return file;
  const old = await link().request("legacy", { id });
  if (!old) return null;
  const adopted = adoptOld({ ...old, id });
  if (!adopted) throw new Error("The house could not be opened yet. Try again in a moment.");
  if (!adopted.ok) throw new Error(unopenable(old.name, adopted.reason));
  return link().request("adopt", { id, text: saveLiveText(adopted.live, revisionOf(adopted.live)) });
}

/** What the person is told of a house that could not be opened: its name, why, and that nothing of it was changed. */
export function unopenable(name: string, reason: string): string {
  return `“${name || "This house"}” could not be opened: ${reason.replace(/[.\s]+$/, "")}. It is still saved, and nothing of it was changed.`;
}

/** A house that could not be opened, in the person's words: what `unopenable` already said, or the reason with the house's name put to it. */
export function openFailure(name: string, error: unknown): string {
  const reason = error instanceof Error && error.message ? error.message : "it could not be read";
  return reason.startsWith("“") ? reason : unopenable(name, reason);
}

/** A house as the service keeps it, tracked from here on. Null where there is no such house. A house that is there and cannot be opened throws a plain sentence naming it (never null: it would look like a house that is gone). */
export async function openStoredHouse(id: string): Promise<Live | null> {
  await loadLiveParts();
  try {
    const file = await storedFile(id);
    if (!file) return null;
    const read = loadLiveText(file.text);
    if (!read.ok) throw new Error(read.reason);
    await houseSync.track(read.live.model.id, file.tip, read.copyRev, file.move);
    return read.live;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("“")) throw error;
    const name = (await listHouses().catch(() => [])).find((row) => row.id === id)?.name ?? "";
    throw new Error(openFailure(name, error));
  }
}

/** An old-format house made into a house of the service's (a new house, a sample, one brought in): its history is made, and kept. */
export async function createStoredHouse(model: HouseModel, origin: HouseOrigin, history?: string): Promise<Live> {
  await loadLiveParts();
  let live: Live | null = null;
  if (history) {
    // a history that came with the house is kept if it is a house's history (`historyForImport` has checked it derives the house that came with it)
    const read = loadLiveText(history);
    if (read.ok) live = read.live;
  }
  if (!live) {
    const adopted = adoptOld(model);
    if (!adopted) throw new Error("The house could not be opened yet. Try again in a moment.");
    if (!adopted.ok) throw new Error(adopted.reason);
    live = adopted.live;
  }
  const tip = revisionOf(live);
  // (the copy it is made with is at its tip, and the history says so)
  await link().request("create", { id: live.model.id, name: live.model.name, text: saveLiveText(live, tip), copy: live.model, origin });
  await houseSync.track(live.model.id, tip, tip);
  return live;
}

/** Rename a house the service keeps and this window does not hold: the rename is an entry of its history, sent like any other. */
export async function renameStoredHouse(id: string, name: string): Promise<void> {
  await loadLiveParts();
  const file = await storedFile(id);
  if (!file) throw new Error("That house is not in the library.");
  const read = loadLiveText(file.text);
  if (!read.ok) throw new Error(read.reason);
  const renamed = renameOnLive(read.live, name);
  const entries = unsentEntries(renamed, file.tip) ?? [];
  if (entries.length === 0) return;
  const reply = await link().request("append", { id, base: file.tip, entries });
  if (!reply.ok) throw new Error("message" in reply ? reply.message : "That house was changed in another window. Try again.");
}

/** A copy of a house, named as the copy is, opened from the service. */
export async function duplicateStoredHouse(id: string, name: string, fromBrowserArchive = false): Promise<Live> {
  const newId = createId("house");
  // (a house kept before histories is given its own first, so that there is a history to copy)
  await loadLiveParts();
  if (!fromBrowserArchive) await storedFile(id);
  const made = await link().request("duplicate", { id, newId, name, ...(fromBrowserArchive ? { fromBrowserArchive } : {}) });
  if (!made) throw new Error("That house is not in the library.");
  const live = await openStoredHouse(newId);
  if (!live) throw new Error("The copy could not be opened.");
  return live;
}

export async function removeStoredHouse(id: string): Promise<void> {
  houseSync.untrack(id);
  forgetEditorPrefs(id);
  await link().request("remove", { id });
}

/** Houses brought in from a file (one house, or a backup of several): each is kept under a new id of its own, with its history where the file carried one. */
export async function importHousePayload(data: unknown): Promise<{ entries: Array<{ id: string; name: string }>; opened: { name: string; model: HouseModel; live: Live }; count: number }> {
  const parsed = parseLibraryImport(data);
  if (!parsed.ok) throw new Error(parsed.message);
  await loadLiveParts();
  const entries: Array<{ id: string; name: string }> = [];
  let opened: { name: string; model: HouseModel; live: Live } | null = null;
  for (const house of parsed.houses) {
    const id = createId("house");
    const model: HouseModel = { ...house.model, id };
    let history: string | undefined;
    if (house.history) {
      try {
        const { historyForImport } = await import("@hearth/model/files");
        history = historyForImport(house.model, house.history, id) ?? undefined;
      } catch {
        /* a house without its history is a house imported at its first open */
      }
    }
    const live = await createStoredHouse(model, "imported", history);
    entries.push({ id, name: live.model.name });
    opened ??= { name: live.model.name, model: live.model, live };
  }
  if (!opened) throw new Error("There was no house in that file.");
  return { entries, opened, count: entries.length };
}

/** Every house of this device as the backup file's text, each with its history where it has one that derives it. */
export async function backupText(): Promise<{ text: string; count: number; skipped: string[] }> {
  await loadLiveParts();
  const rows = await listHouses();
  const out: Array<{ id: string; model: HouseModel; meta: { name: string; updatedAt: string }; history?: string }> = [];
  const skipped: string[] = [];
  for (const row of rows) {
    // (a house that cannot be opened is named in the backup's own words rather than left out without a word)
    let file: HouseFile | null;
    try {
      file = await storedFile(row.id);
    } catch (error) {
      skipped.push(error instanceof Error ? error.message : unopenable(row.name, "it could not be read"));
      continue;
    }
    if (!file) continue;
    const read = loadLiveText(file.text);
    if (!read.ok) {
      skipped.push(unopenable(row.name, read.reason));
      continue;
    }
    let history: string | undefined;
    try {
      const { historyForImport } = await import("@hearth/model/files");
      history = historyForImport(read.live.model, file.text, row.id) ?? undefined;
    } catch {
      /* the house goes without it */
    }
    out.push({ id: row.id, model: read.live.model, meta: { name: row.name, updatedAt: new Date(row.updatedAtMs).toISOString() }, ...(history ? { history } : {}) });
  }
  return { text: `${JSON.stringify({ v: 1, exportedAt: new Date().toISOString(), entries: out }, null, 2)}\n`, count: out.length, skipped };
}
