"use client";

import { flushHouses } from "@/editor/houses";
import { platform } from "@/platform";

/**
 * Save every house on this device to one file. Desktop picks the place;
 * the browser downloads it. Returns a sentence for the person, or null
 * when they cancelled.
 */
export async function backUpAllHouses(): Promise<string | null> {
  // what this window changed has reached the service before anything is read back from it
  await flushHouses();
  const done = await platform().files.backUp();
  if (!done) return null;
  if ("savedTo" in done) return `Backed up houses to ${done.savedTo}.`;
  const entries = { length: done.count };
  const left = done.skipped.length > 0 ? ` ${done.skipped.join(" ")}` : "";
  return `Backed up ${entries.length} ${entries.length === 1 ? "house" : "houses"}.${left}`;
}
