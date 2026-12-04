import { createEmptyHouse } from "@/core/samples/empty";
import { createNotASquareHouse } from "@/core/samples/not-a-square";
import { createId } from "@/core/ids";
import type { HouseModel } from "@/core/model/types";
import { buildDefaultHouse } from "@/systems/sample";
import { sanitizeProjectName } from "@/editor/onboarding/rules";
import { useEditorStore } from "@/editor/store";
import { platform } from "@/platform";
import { createStoredHouse, duplicateStoredHouse, houseHost, openStoredHouse, rememberHouse, removeStoredHouse, renameStoredHouse } from "../houses";
import { historyView, renameOnLive, loadLiveParts, type Live } from "../live-session";
import {
  evictHouseSnapshot,
  peekHouseModel,
  updateHiddenHouseSnapshot,
  peekHouseSnapshot,
  peekProjectMeta,
  rememberProjectMeta,
} from "./project-cache";
import { experienceProjectId, sameExperienceProject } from "./recents";
import { useExperienceStore } from "./store";
import type { ExperienceProject, PersistenceKind, ProjectKind } from "./types";
import type { BroughtIn } from "@/platform/types";

interface PreparedProject {
  name: string;
  path: string | null;
  kind: ProjectKind;
  model: HouseModel;
  persistence: PersistenceKind;
  /** The house's history, where it came from the house service (a house offered without one is an old-format house, imported once). */
  live?: Live | null;
}

type PrepareProjectResult =
  | { ok: true; project: PreparedProject; importedCount?: number }
  | { ok: false; reason: "cancelled" | "blocked" | "failed"; message: string };

export function experienceFromPrepared(project: PreparedProject): ExperienceProject {
  return {
    name: project.name,
    path: project.path,
    kind: project.kind,
    houseId: project.model.id,
  };
}

export function applyPreparedProject(project: PreparedProject): void {
  // loadModel stashes the outgoing house into the switch cache synchronously, so toggling back stays instant. Nothing is written here: the house service keeps every house, and what the
  // person changed in the one they leave has already been sent to it.
  useEditorStore.getState().loadModel(project.model, project.live ?? undefined);
  rememberHouse(project.model.id);
  rememberProjectMeta(project.model.id, {
    name: project.name,
    path: project.path,
    kind: project.kind,
    persistence: project.persistence,
  });
  useExperienceStore.getState().setProject(experienceFromPrepared(project), project.persistence);
}

const NOT_SAVED_HERE = "That house is no longer saved here.";

function ok(project: PreparedProject): PrepareProjectResult {
  return { ok: true, project };
}

function failed(message: string, reason: "cancelled" | "failed" = "failed"): PrepareProjectResult {
  return { ok: false, reason, message };
}

function failure(err: unknown, fallback: string): PrepareProjectResult {
  return failed(err instanceof Error ? err.message : fallback);
}

/** Where the houses are kept, as the studio words it: the desktop app's library, or this browser (or the machine it is paired to). */
async function persistenceKind(): Promise<PersistenceKind> {
  return (await houseHost().catch(() => "browser")) === "desktop" ? "desktop" : "browser";
}

/** A house the service keeps, with its history, as a project. */
export async function preparedProject(live: Live, kind: ProjectKind, fallbackName?: string): Promise<PreparedProject> {
  const persistence = await persistenceKind();
  // the desktop app keeps its own note of which house is open, and says where the house's folder is; the house itself is not read from it
  const note = persistence === "desktop" ? await platform().houses.noteOpened(live.model.id) : { path: null };
  return { name: live.model.name || fallbackName || "House", path: note.path, kind, model: live.model, persistence, live };
}

/**
 * Instant revisit: this house is still in memory with its validation, undo history, and camera. Skip the round trip: it is kept up to date by what the service tells this window.
 */
function openFromMemory(houseId: string): PrepareProjectResult | null {
  const model = peekHouseModel(houseId);
  const meta = peekProjectMeta(houseId);
  if (!model || !meta) return null;
  return ok({ name: meta.name, path: meta.path, kind: meta.kind, model, persistence: meta.persistence });
}

async function openFromService(houseId: string, fallback: { name: string; kind: ProjectKind }): Promise<PrepareProjectResult | null> {
  try {
    const live = await openStoredHouse(houseId);
    return live ? ok(await preparedProject(live, fallback.kind, fallback.name)) : null;
  } catch (err) {
    return failure(err, "Could not open that house.");
  }
}

export async function switchOpenProject(target: ExperienceProject): Promise<PrepareProjectResult> {
  const current = useExperienceStore.getState().project;
  if (current && sameExperienceProject(current, target)) {
    return ok({
      name: current.name,
      path: current.path,
      kind: current.kind,
      model: useEditorStore.getState().model,
      persistence: useExperienceStore.getState().persistence,
    });
  }

  // Id-keyed: survives renames. A path is a legacy folder, adopted into the library by the desktop app.
  const houseId = target.houseId || experienceProjectId(target);
  // NOTE: deleting a house must call evictHouseSnapshot(id), or a deleted house keeps being served from memory.
  const cached = openFromMemory(houseId);
  if (cached) return cached;
  if (houseId && !houseId.includes("/") && !houseId.includes("\\")) {
    const stored = await openFromService(houseId, target);
    if (stored) return stored;
  }

  const folder = target.path ? await platform().houses.openRecentFolder(target.path) : null;
  if (!folder) return failed(NOT_SAVED_HERE);
  if ("failed" in folder) return failed(folder.failed);
  try {
    // a folder the app adopted into its library: the service imports its old-format house once and keeps it from then on; one the app could not adopt is given to the service as a new house
    const adopted = folder.opened.id ?? folder.opened.model.id;
    const live = (await openStoredHouse(adopted)) ?? (await createStoredHouse(folder.opened.model, "migrated"));
    return ok({ name: folder.opened.name, path: folder.opened.path, kind: "opened", model: live.model, persistence: "desktop", live });
  } catch (err) {
    return failure(err, "Could not open that house.");
  }
}

/**
 * Switch to the project that owns a thread. Identity is the house/library id, never a filesystem path: a thread stamp is a house id, and a miss means the house was deleted or never migrated.
 */
export async function switchToThreadProject(input: {
  threadProjectId: string;
  threadProjectName: string;
}): Promise<PrepareProjectResult> {
  const { recents } = useExperienceStore.getState();
  const target = recents.find((row) => experienceProjectId(row) === input.threadProjectId);
  if (target) return switchOpenProject(target);

  // Direct id open without a recents row (renamed, evicted, legacy stamp). Still instant when the house is cached from an earlier visit.
  const id = input.threadProjectId;
  const cached = openFromMemory(id);
  if (cached) return cached;
  if (/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id)) {
    const opened = await openFromService(id, { name: input.threadProjectName, kind: "opened" });
    if (opened) return opened;
  }

  return failed(NOT_SAVED_HERE);
}

function named(model: HouseModel, name: string): HouseModel {
  const now = new Date().toISOString();
  // Every new house gets a fresh id. The bundled sample carries a stable `house_sample_hearth` id, so reusing it would make all houses share one storage key, one project identity, and one canvas.
  return { ...model, id: createId("house"), name, createdAt: now, updatedAt: now };
}

export function buildNamedHouse(kind: "scratch" | "sample", name: string): HouseModel {
  const trimmed = sanitizeProjectName(name);
  if (kind === "scratch") return named(createEmptyHouse(), trimmed);
  try {
    return named(buildDefaultHouse(), trimmed);
  } catch {
    return named(createNotASquareHouse(), trimmed);
  }
}

/** Rename a saved house everywhere it lives: its history (an entry, which undo takes back), memory, and the sidebar. */
export async function renameHouse(houseId: string, rawName: string): Promise<void> {
  const name = sanitizeProjectName(rawName);
  await loadLiveParts();
  const open = useEditorStore.getState().live;
  if (open?.model.id === houseId) {
    // the open house: a rename is an edit like any other, so it is undone like one and sent like one
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name } }, "Rename the house");
  } else {
    const held = peekHouseSnapshot(houseId);
    if (held?.live) {
      const renamed = renameOnLive(held.live, name);
      updateHiddenHouseSnapshot(houseId, { model: renamed.model, live: renamed, history: historyView(renamed) });
      const { houseSync } = await import("../store");
      houseSync.touch(houseId);
    } else {
      await renameStoredHouse(houseId, name);
    }
  }
  const meta = peekProjectMeta(houseId);
  if (meta) rememberProjectMeta(houseId, { ...meta, name });
  useExperienceStore.getState().renameRecent(houseId, name);
}

/**
 * Remove a saved house for good. The caller moves off it first if it is open. Clears every in-memory copy so a deleted house is never written back.
 */
export async function deleteHouse(houseId: string): Promise<void> {
  await removeStoredHouse(houseId);
  evictHouseSnapshot(houseId);
  await platform().houses.forget(houseId).catch(() => undefined);
  useExperienceStore.getState().removeRecent(houseId);
}

/** A copy of a house, named as the copy is: another house in the library, opened. */
export async function duplicateHouse(houseId: string): Promise<PrepareProjectResult> {
  try {
    const source = peekProjectMeta(houseId)?.name ?? useEditorStore.getState().model.name;
    const live = await duplicateStoredHouse(houseId, `${source} copy`);
    return ok(await preparedProject(live, "opened"));
  } catch (err) {
    return failure(err, "Could not duplicate the house.");
  }
}

/**
 * New house creates another library entry and leaves the old one saved. Never replaces, never needs a folder picker, never blocks on saved work.
 */
export async function prepareNewProject(input: {
  name: string;
  kind: "scratch" | "sample";
  hasSavedWork?: boolean;
  confirmedReplace?: boolean;
}): Promise<PrepareProjectResult> {
  const model = buildNamedHouse(input.kind, input.name);
  try {
    const live = await createStoredHouse(model, input.kind);
    return ok(await preparedProject(live, input.kind));
  } catch (err) {
    return failure(err, "Could not create the house.");
  }
}

/** Bring a house file, a shared copy or a backup in (the settings row and the file menu): the app's own dialog on the desktop, the file the page's chooser picked in a browser. */
export function bringHousesIn(file?: File): Promise<BroughtIn> {
  return platform().houses.bringIn(file);
}
