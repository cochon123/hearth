import { safeParseHouseModel } from "@/core/model/schema";
import type { HouseModel } from "@/core/model/types";

interface ImportedHouse {
  model: HouseModel;
  name: string;
  /** The history file that travelled with the house (stage 6 of the switch-over), if the copy carried one. Not checked here: whoever brings the house in checks that it derives the house. */
  history?: string;
}

type LibraryImport =
  | { ok: true; houses: ImportedHouse[]; backup: boolean }
  | { ok: false; message: string };

const IMPORT_FAIL =
  "That house copy is not valid. Plans and sheets can't be reopened for editing.";

function parseOneHouse(data: unknown): HouseModel | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as { model?: unknown; elements?: unknown };
  const payload = "model" in obj && !("elements" in obj) ? obj.model : data;
  const parsed = safeParseHouseModel(payload);
  return parsed.success ? parsed.data : null;
}

/**
 * Accept a single Hearth house or a library backup `{ entries: [...] }`.
 * Backups restore every house they still contain.
 */
/** The history a copy of a house carries: a text under `hearthHistory` of the house itself (a shared copy), or `history` of the entry (a backup). */
function historyOf(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const o = data as { hearthHistory?: unknown; history?: unknown };
  const text = typeof o.hearthHistory === "string" ? o.hearthHistory : typeof o.history === "string" ? o.history : undefined;
  return text && text.length > 0 ? text : undefined;
}

export function parseLibraryImport(data: unknown): LibraryImport {
  if (data && typeof data === "object" && Array.isArray((data as { entries?: unknown }).entries)) {
    const houses: ImportedHouse[] = [];
    for (const row of (data as { entries: unknown[] }).entries) {
      if (!row || typeof row !== "object") continue;
      const rec = row as { model?: unknown; meta?: { name?: unknown } };
      const model = parseOneHouse("model" in rec ? rec.model : row);
      if (!model) continue;
      const named = typeof rec.meta?.name === "string" && rec.meta.name.trim() ? rec.meta.name : model.name;
      const history = historyOf(row);
      houses.push({ model, name: named, ...(history ? { history } : {}) });
    }
    if (houses.length === 0) {
      return { ok: false, message: "That backup has no houses Hearth can reopen." };
    }
    return { ok: true, houses, backup: true };
  }

  const model = parseOneHouse(data);
  if (!model) return { ok: false, message: IMPORT_FAIL };
  const history = historyOf(data);
  return { ok: true, houses: [{ model, name: model.name, ...(history ? { history } : {}) }], backup: false };
}

export function broughtInNotice(count: number): string {
  if (count > 1) {
    return `Brought in ${count} houses as copies. Changes stay in Hearth until you export.`;
  }
  return "Brought in as a copy. Changes stay in Hearth until you export.";
}
