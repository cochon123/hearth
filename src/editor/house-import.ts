"use client";

import type { HouseClient } from "@/service/client";
import type { HouseFile, HouseOp, HouseRequests } from "@/service/protocol";
import type { HouseMove, IncomingHouse, MoveReceipt } from "@/service/house-handoff";
import { loadLiveParts, loadLiveText, renameOnLive, saveLiveText, type Live } from "./live-session";
import { openBrowserWorker, type HouseLink } from "./house-link";

export interface MoveReport {
  moved: string[];
  separated: string[];
  failed: string[];
}

/** Do not start a worker just to learn that a browser has no library. */
async function browserHoldsHouses(): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false;
  if (!indexedDB.databases) return true;
  try {
    return (await indexedDB.databases()).some((db) => db.name === "hearth-houses");
  } catch {
    return true;
  }
}

function bounded<K extends HouseOp>(
  link: Pick<HouseLink, "request">,
  op: K,
  args: HouseRequests[K]["req"],
): Promise<HouseRequests[K]["res"]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Hearth took too long to answer.")), 8_000);
    void link.request(op, args).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

function read(file: HouseFile): Live {
  const loaded = loadLiveText(file.text);
  if (!loaded.ok) throw new Error(loaded.reason);
  return loaded.live;
}

function at(live: Live, tip: string): number {
  return live.history.base === tip ? 0 : (live.history.entries.find((entry) => entry.digest === tip)?.seq ?? -1);
}

async function plan(target: HouseLink, frozen: HouseFile, key: string): Promise<IncomingHouse> {
  const live = read(frozen);
  const original = live.model.id;
  const there = await bounded(target, "open", { id: original });
  const older = there ? at(live, there.tip) : -1;
  if (there && (older >= 0 || at(read(there), frozen.tip) >= 0)) {
    return {
      receipt: { key, id: original, tip: frozen.tip },
      change: { type: "existing", base: there.tip, entries: older < 0 ? [] : live.history.entries.slice(older) },
    };
  }
  const fork = there || await bounded(target, "legacy", { id: original });
  if (!fork) return { receipt: { key, id: original, tip: frozen.tip }, change: { type: "new", text: frozen.text, copy: live.model } };

  const id = `house_browser_${key.replaceAll("-", "")}`;
  const copied = renameOnLive(live, `${live.model.name} (from this browser)`);
  const { rekeyHistory } = await import("@hearth/model/files");
  const text = rekeyHistory(saveLiveText(copied), id);
  if (!text) throw new Error("A separate copy could not be made.");
  return { receipt: { key, id, tip: frozen.tip }, change: { type: "new", text, copy: { ...copied.model, id } } };
}

export async function finishBrowserMove(target: HouseLink, client: Pick<HouseClient, "request">, id: string, receipt: MoveReceipt): Promise<string> {
  const { id: destination } = await bounded(target, "movePublish", receipt);
  await bounded(client, "movePublished", { id, receipt, destination });
  return destination;
}

/** A browser keeps accepting edits until a move is attempted, then only after a failed move. A verified move is recoverable from the worker even when publish did not answer. */
export async function moveBrowserHouses(target: HouseLink, open: () => Promise<HouseClient> = openBrowserWorker, moved?: (id: string, move: HouseMove) => void, daemon?: string): Promise<MoveReport | null> {
  if (!(await browserHoldsHouses())) return null;
  const client = await open();
  try {
    return await moveSavedBrowserHouses(target, client, moved, daemon);
  } finally {
    client.close();
  }
}

/** Move houses from an existing browser connection, starting with the one the person has open. */
export async function moveSavedBrowserHouses(
  target: HouseLink,
  client: Pick<HouseClient, "request">,
  moved?: (id: string, move: HouseMove) => void,
  daemon?: string,
  first?: string,
): Promise<MoveReport | null> {
  const report: MoveReport = { moved: [], separated: [], failed: [] };
  const rows = await client.request("list", {});
  if (rows.length === 0) return null;
  await loadLiveParts();
  const priority = rows.findIndex((row) => row.id === first);
  if (priority > 0) rows.unshift(rows.splice(priority, 1)[0]!);
  for (const row of rows) {
    if (row.move?.state === "moving") continue;
    const key = crypto.randomUUID();
    try {
      let receipt = row.move?.state === "moved" ? row.move.receipt : undefined;
      if (!receipt) {
        const frozen = await bounded(client, "moveFreeze", { id: row.id, key });
        const prepared = await plan(target, frozen, key);
        receipt = await bounded(target, "movePrepare", prepared);
        if (receipt.tip !== frozen.tip || receipt.id !== prepared.receipt.id || receipt.key !== key) {
          throw new Error("Hearth could not confirm the saved version.");
        }
        await bounded(client, "moveRetire", { id: row.id, receipt, daemon });
      }
      let destination = row.move?.state === "moved" ? row.move.destination : undefined;
      if (!destination) {
        destination = await finishBrowserMove(target, client, row.id, receipt);
        (destination === row.id ? report.moved : report.separated).push(row.name);
      }
      moved?.(row.id, { state: "moved", receipt, published: true, destination });
    } catch {
      // Releasing the lease cannot make a durably retired house editable again.
      await bounded(client, "moveThaw", { id: row.id, key }).catch(() => undefined);
      report.failed.push(row.name);
    }
  }
  return report.moved.length || report.separated.length || report.failed.length ? report : null;
}

export function moveNotice(report: MoveReport | null): string | null {
  if (!report) return null;
  const parts = report.separated.map((name) => `Both versions of “${name}” were kept. The one from this browser is called “${name} (from this browser)”.`);
  parts.push(...report.failed.map((name) => `“${name}” could not finish moving to Hearth on this computer. Its saved version is still in this browser.`));
  return parts.join(" ") || null;
}
