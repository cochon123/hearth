import type { HouseElement } from "../model/elements";
import type { HouseModel } from "../model/types";

const TAG = /^layout:([^:]+):([^:]+):(source|instance)$/;

export function layoutTag(setId: string, slot: string, role: "source" | "instance"): string {
  return `layout:${setId}:${slot}:${role}`;
}

export function addLayoutTag(tags: string[] | undefined, tag: string): string[] {
  if (!tags || tags.length === 0) return [tag];
  if (tags.includes(tag)) return tags;
  return [...tags, tag];
}

function parseLayoutTag(
  tag: string,
): { setId: string; slot: string; role: "source" | "instance" } | null {
  const match = TAG.exec(tag);
  if (!match) return null;
  return { setId: match[1]!, slot: match[2]!, role: match[3] as "source" | "instance" };
}

export function isLayoutInstance(el: HouseElement): boolean {
  return Boolean(el.tags?.some((tag) => parseLayoutTag(tag)?.role === "instance"));
}

interface LayoutSummary {
  setId: string;
  typical: number;
  copies: number;
  placedOn: { levelId: string; name: string; copies: number }[];
}

export function collectLayoutSummaries(model: HouseModel): LayoutSummary[] {
  const bySet = new Map<
    string,
    { typical: Set<string>; copies: number; byLevel: Map<string, number> }
  >();
  for (const el of Object.values(model.elements)) {
    for (const tag of el.tags ?? []) {
      const parsed = parseLayoutTag(tag);
      if (!parsed) continue;
      const group = bySet.get(parsed.setId) ?? {
        typical: new Set<string>(),
        copies: 0,
        byLevel: new Map<string, number>(),
      };
      if (parsed.role === "source") group.typical.add(parsed.slot);
      else {
        group.copies += 1;
        group.byLevel.set(el.levelId, (group.byLevel.get(el.levelId) ?? 0) + 1);
      }
      bySet.set(parsed.setId, group);
    }
  }
  const levels = new Map(model.levels.map((level) => [level.id, level.name]));
  return [...bySet.entries()].map(([setId, group]) => ({
    setId,
    typical: group.typical.size,
    copies: group.copies,
    placedOn: [...group.byLevel.entries()].map(([levelId, copies]) => ({
      levelId,
      name: levels.get(levelId) ?? levelId,
      copies,
    })),
  }));
}
