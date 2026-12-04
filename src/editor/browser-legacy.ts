"use client";

/**
 * Houses a browser kept before there was a house service: the single slot (`hearth.house.v1`, with the history beside it in `hearth.history.v1`) and the browser library (`hearth.library.*`, in
 * IndexedDB, or in local storage where IndexedDB was not there). They are brought into the service once, best effort, through the same door every house comes in by (the history where there is
 * one, else the importer). Nothing is deleted or changed in the old storage, so a house that cannot be brought in is still there; the person is told which, in plain words. Each house is tried once
 * (a list of the ones that were is kept in the browser), and a house the service already has under that id is left alone.
 */
import { get } from "idb-keyval";
import { safeParseHouseModel } from "@/core/model/schema";
import type { HouseModel } from "@/core/model/types";
import type { HouseLink } from "./house-link";
import { adoptOld, loadLiveParts, loadLiveText, revisionOf, saveLiveText, type Live } from "./live-session";

const SLOT_KEY = "hearth.house.v1";
const SLOT_HISTORY_KEY = "hearth.history.v1";
const INDEX_KEY = "hearth.library.index.v1";
const houseKey = (id: string) => `hearth.library.${id}.house`;
const historyKey = (id: string) => `hearth.library.${id}.history`;
const TRIED_KEY = "hearth.legacyHousesTried.v1";

export interface LegacyReport {
  moved: string[];
  /** Houses that could not be brought in, by name, with what went wrong. */
  failed: Array<{ name: string; reason: string }>;
}

interface Candidate {
  id: string;
  /** The house as the old storage held it (the old-format copy). */
  model?: unknown;
  /** The text of its history, where it had one. */
  history?: string;
}

function tried(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(TRIED_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function rememberTried(ids: Set<string>): void {
  try {
    localStorage.setItem(TRIED_KEY, JSON.stringify([...ids]));
  } catch {
    /* tried again next time; a house the service has by then is left alone */
  }
}

function localJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : undefined;
  } catch {
    return undefined;
  }
}

/** A value the old library kept: in IndexedDB, or (where that failed) in local storage as JSON. */
async function stored(key: string): Promise<unknown> {
  try {
    const value = await get(key);
    if (value !== undefined) return value;
  } catch {
    /* fall through to local storage */
  }
  return localJson(key);
}

const asText = (value: unknown): string | undefined => {
  if (typeof value === "string" && value) return value;
  const file = (value as { file?: unknown } | null | undefined)?.file;
  return typeof file === "string" && file ? file : undefined;
};

/** Every house the old storage holds, once each: for an id held twice (the slot and the library), the history over the copy, and the longer history. */
async function candidates(): Promise<Candidate[]> {
  const byId = new Map<string, Candidate>();
  const add = (id: string, model: unknown, history: string | undefined) => {
    const have = byId.get(id);
    if (!have) {
      byId.set(id, { id, ...(model !== undefined ? { model } : {}), ...(history ? { history } : {}) });
      return;
    }
    if (history && (!have.history || entriesOf(history) > entriesOf(have.history))) have.history = history;
    if (model !== undefined && (have.model === undefined || updatedAtOf(model) > updatedAtOf(have.model))) have.model = model;
  };
  // the single slot: the house the window had open last
  const slot = localJson(SLOT_KEY) as { model?: unknown } | undefined;
  const slotModel = slot && typeof slot === "object" ? (slot.model ?? slot) : undefined;
  const slotId = (slotModel as { id?: unknown } | undefined)?.id;
  const slotHistory = localJson(SLOT_HISTORY_KEY) as { file?: unknown; houseId?: unknown } | undefined;
  const historyId = typeof slotHistory?.houseId === "string" ? slotHistory.houseId : typeof slotId === "string" ? slotId : undefined;
  if (typeof slotId === "string") add(slotId, slotModel, historyId === slotId ? asText(slotHistory) : undefined);
  if (historyId && historyId !== slotId) add(historyId, undefined, asText(slotHistory));
  // the browser library
  const index = await stored(INDEX_KEY);
  for (const id of Array.isArray(index) ? index.filter((x): x is string => typeof x === "string") : []) {
    add(id, await stored(houseKey(id)), asText(await stored(historyKey(id))));
  }
  return [...byId.values()].filter((c) => c.model !== undefined || c.history !== undefined);
}

const updatedAtOf = (model: unknown): string => String((model as { updatedAt?: unknown } | null)?.updatedAt ?? "");

/** How many entries a history text holds, roughly (a line each): to tell the longer of two histories of one house, not to read either. */
function entriesOf(history: string): number {
  return history.split("\n").length;
}

/** The house as a live history: the history where it reads, else the importer's reading of the copy. Throws, in plain words, where neither can be read. */
function liveOf(candidate: Candidate): Live {
  if (candidate.history) {
    const read = loadLiveText(candidate.history);
    if (read.ok) return read.live;
  }
  if (candidate.model === undefined) throw new Error("The saved house is damaged, or was written by a newer version.");
  const parsed = safeParseHouseModel(candidate.model);
  if (!parsed.success) throw new Error(parsed.message);
  const adopted = adoptOld({ ...parsed.data, id: candidate.id });
  if (!adopted) throw new Error("The house could not be read yet.");
  if (!adopted.ok) throw new Error(adopted.reason);
  return adopted.live;
}

const nameOf = (candidate: Candidate): string => {
  const model = candidate.model as { name?: unknown } | undefined;
  return typeof model?.name === "string" && model.name ? model.name : "A house kept in this browser";
};

/** Bring the old browser storage's houses into the service, once. Null where there was nothing to do. */
export async function moveLegacyBrowserHouses(target: HouseLink): Promise<LegacyReport | null> {
  const done = tried();
  let todo: Candidate[];
  try {
    todo = (await candidates()).filter((c) => !done.has(c.id));
  } catch {
    return null;
  }
  if (todo.length === 0) return null;
  await loadLiveParts();
  const report: LegacyReport = { moved: [], failed: [] };
  for (const candidate of todo) {
    try {
      // a house the service has already (this browser kept it there, or another window brought it in) is left alone
      if ((await target.request("open", { id: candidate.id })) || (await target.request("legacy", { id: candidate.id }))) {
        done.add(candidate.id);
        continue;
      }
      const live = liveOf(candidate);
      const model: HouseModel = live.model;
      // (a history says whose it is: the house is kept under that id)
      if (model.id !== candidate.id && ((await target.request("open", { id: model.id })) || (await target.request("legacy", { id: model.id })))) {
        done.add(candidate.id);
        continue;
      }
      await target.request("create", { id: model.id, name: model.name, text: saveLiveText(live, revisionOf(live)), copy: model, origin: "migrated" });
      done.add(candidate.id);
      report.moved.push(model.name);
    } catch (error) {
      // (tried once: the old storage is untouched, so the house is still there; the person is told which, now)
      done.add(candidate.id);
      report.failed.push({ name: nameOf(candidate), reason: error instanceof Error ? error.message : "It could not be read." });
    }
  }
  rememberTried(done);
  return report.moved.length === 0 && report.failed.length === 0 ? null : report;
}

/** What to tell the person of houses that could not be brought in; null where there is nothing to say. */
export function legacyNotice(report: LegacyReport | null): string | null {
  if (!report || report.failed.length === 0) return null;
  const names = report.failed.map((f) => `“${f.name}”`).join(", ");
  return `${report.failed.length === 1 ? "A house" : "Some houses"} saved in this browser by an earlier version could not be brought into Hearth: ${names}. ${report.failed.length === 1 ? "It is" : "They are"} still saved in this browser, and nothing of ${report.failed.length === 1 ? "it" : "them"} was changed.`;
}
