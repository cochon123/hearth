import type { HouseModel } from "@/core/model/types";
import { plainName } from "@/agent/tools/step-names";

/** What the person's own values were put back on when a finished pass was added to a house they had changed meanwhile (`mergeTurn`, `keepPerson`). */
export interface KeptParts {
  ids: readonly string[];
  name: boolean;
  settings: boolean;
}

const MOST_NAMED = 4;

/** The sentence the person reads: which parts of the house stayed as they made them, said as they would say it. Null where nothing was put back. */
export function keptPartsNote(kept: KeptParts | undefined, houses: readonly HouseModel[]): string | null {
  if (!kept) return null;
  const named = (id: string): string => {
    for (const model of houses) {
      const el = model.elements[id];
      if (el) return plainName(el).toLowerCase();
    }
    return "a part of the house";
  };
  const parts = [
    ...(kept.name ? ["the house's name"] : []),
    ...(kept.settings ? ["the house's settings"] : []),
    ...[...new Set(kept.ids.map(named))].map((n) => (n.startsWith("a ") || n.startsWith("the ") ? n : `the ${n}`)),
  ];
  if (parts.length === 0) return null;
  const shown = parts.slice(0, MOST_NAMED);
  const rest = parts.length - shown.length;
  const list = rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0]!;
  return `You changed ${list} while I was working, so I kept your version and added the rest of my changes.`;
}
