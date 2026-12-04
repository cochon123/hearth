"use client";

/**
 * A copy of the house the person can keep or send (stage 6 of docs/rebuild/step4-switch.md): the house in the old format, which is what every reader of a house reads, and, for a house on a
 * history, the history beside it under `hearthHistory`. A reader that does not know the key ignores it; Hearth bringing the copy in checks that the history derives the house it came with, and
 * keeps the whole history if it does.
 */
import type { HouseModel } from "@/core/model/types";
import { serializeHouse } from "./persistence";
import { liveForModel, saveLiveText } from "./live-session";

/** The history file of the revision of the house this shape was derived from, or undefined where the house is not on a history. Never throws (it is used by a crash backup). */
export function historyToShare(model: HouseModel): string | undefined {
  try {
    const live = liveForModel(model);
    return live ? saveLiveText(live) : undefined;
  } catch {
    return undefined;
  }
}

/** The text of a shared copy: `serializeHouse` exactly, with the history beside the house when it has one. */
export function sharedCopyText(model: HouseModel): string {
  const history = historyToShare(model);
  return history ? `${JSON.stringify({ ...model, hearthHistory: history }, null, 2)}\n` : serializeHouse(model);
}
