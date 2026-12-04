import type { HouseModel } from "@/core/model/types";
import { isRoom } from "@/core/model/guards";
import { elementLabel, kindLabel } from "@/core/model/element-labels";
import { registeredIntents } from "@/editor/intent-catalog";

/** First asks for an empty lot: whole houses, never edits to rooms that don't exist. */
export const EMPTY_LOT_PROMPTS = [
  "A two-bedroom cabin with a south porch",
  "A family house with three bedrooms on two floors",
  "A one-storey home with an open kitchen and living room",
  "A small studio with a sleeping loft",
] as const;

/** True once the house has walls or rooms to talk about. */
export function hasHouseToChange(model: HouseModel): boolean {
  return Object.values(model.elements).some((el) => el.kind === "wall" || isRoom(el));
}

/**
 * A first ask on an empty lot, or one of its starters, asks for a whole house,
 * however short the wording. The plan check after the turn treats it that way.
 */
export function startsWholeHouse(model: HouseModel, prompt?: string): boolean {
  return !hasHouseToChange(model) ||
    (prompt !== undefined && (EMPTY_LOT_PROMPTS as readonly string[]).includes(prompt));
}

/** The readiness question stays among the starters for every house. */
export const FIX_BEFORE_BUILDING_PROMPT = "What still needs fixing before it can be built?";

const OUTDOOR_NAME = /\b(terrace|patio|deck|porch|veranda|loggia|balcony)\b/i;

/**
 * Up to four first asks that fit the house on screen: whole-house briefs on an
 * empty lot, otherwise changes the house does not already have, plus the
 * readiness question.
 */
export function starterPrompts(model: HouseModel): string[] {
  if (!hasHouseToChange(model)) return [...EMPTY_LOT_PROMPTS];
  const rooms = Object.values(model.elements).filter(isRoom);
  const ground = model.levels[0]?.id;
  const has = (type: string, levelId?: string) =>
    rooms.some((room) => room.roomType === type && (levelId === undefined || room.levelId === levelId));
  const upper = model.levels.slice(1).map((level) => level.id);
  const bedrooms = rooms.filter((room) => room.roomType === "bedroom").length;
  const hasOutdoorRoom = rooms.some(
    (room) => room.tags?.includes("envelope:open-to-sky") || OUTDOOR_NAME.test(room.name ?? ""),
  );

  const changes: string[] = [];
  if (has("kitchen") && has("living")) changes.push("Open the kitchen into the living room");
  if (upper.length > 0 && !upper.some((id) => has("bathroom", id))) {
    changes.push("Give the house a bathroom upstairs");
  }
  if (!has("powder", ground) && !has("bathroom", ground)) changes.push("Add a powder room by the entry");
  if (!hasOutdoorRoom) changes.push("Add a covered terrace off the living space");
  changes.push(bedrooms > 0 ? "Add another bedroom" : "Add a bedroom");
  if (has("living")) changes.push("Bring more daylight into the living room");
  return [...changes.slice(0, 3), FIX_BEFORE_BUILDING_PROMPT];
}

export interface SlashItem {
  id: string;
  label: string;
  hint: string;
  insert: string;
  action?: "insert" | "issues" | "model" | "effort";
}

/** Slash menu for the agent composer: intents, issues, model, effort. No command types. */
export function composerSlashSuggestions(token: string): SlashItem[] {
  const q = token.replace(/^\//, "").toLowerCase();
  const items: SlashItem[] = [
    {
      id: "issues",
      label: "Look at plan problems",
      hint: "Ask Hearth to check and fix them",
      insert: "/issues",
      action: "issues",
    },
    {
      id: "model",
      label: "Choose a model",
      hint: "Open the model list",
      insert: "/model",
      action: "model",
    },
    {
      id: "effort",
      label: "How careful to be",
      hint: "Open the care list",
      insert: "/effort",
      action: "effort",
    },
    ...registeredIntents().map((intent) => ({
      id: intent.id,
      label: intent.label,
      hint: intent.keywords?.join(", ") || intent.group || "Intent",
      insert: `/${intent.label.toLowerCase()} `,
      action: "insert" as const,
    })),
  ];
  return filterSlash(items, q);
}

function filterSlash(items: SlashItem[], q: string): SlashItem[] {
  const filtered = q
    ? items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.hint.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q),
      )
    : items;
  return filtered.slice(0, 12);
}

export interface MentionItem {
  id: string;
  label: string;
  hint: string;
  insert: string;
  kind: "element" | "room" | "level" | "selection";
  ids: string[];
}

export function mentionSuggestions(input: {
  token: string;
  model: HouseModel;
  selectionIds: string[];
}): MentionItem[] {
  const q = input.token.replace(/^@/, "").toLowerCase();
  const items: MentionItem[] = [];
  const seen = new Set<string>();
  const push = (
    id: string,
    label: string,
    hint: string,
    kind: MentionItem["kind"],
    ids: string[],
  ) => {
    if (seen.has(id)) return;
    seen.add(id);
    if (q && !label.toLowerCase().includes(q) && !hint.toLowerCase().includes(q) && !id.toLowerCase().includes(q)) return;
    items.push({
      id,
      label,
      hint,
      insert: `@${label.replace(/\s+/g, "_")}`,
      kind,
      ids,
    });
  };

  if (input.selectionIds.length > 0) {
    push(
      "__selection__",
      "Current selection",
      selectionHint(input.model, input.selectionIds),
      "selection",
      [...input.selectionIds],
    );
  }

  for (const id of input.selectionIds) {
    if (items.length >= 12) return items;
    const el = input.model.elements[id];
    if (!el) continue;
    const kind: MentionItem["kind"] = isRoom(el) ? "room" : "element";
    push(el.id, elementLabel(el), `${kindLabel(el.kind)} · selected`, kind, [el.id]);
  }

  for (const level of input.model.levels) {
    if (items.length >= 12) return items;
    push(level.id, level.name, "Level", "level", [level.id]);
  }

  for (const id in input.model.elements) {
    if (items.length >= 12) return items;
    const el = input.model.elements[id]!;
    const kind: MentionItem["kind"] = isRoom(el) ? "room" : "element";
    const hint = isRoom(el) ? el.roomType : kindLabel(el.kind);
    push(el.id, elementLabel(el), hint, kind, [el.id]);
  }

  return items;
}

function selectionHint(model: HouseModel, ids: string[]): string {
  const kinds = new Map<string, number>();
  for (const id of ids) {
    const el = model.elements[id];
    const label = el ? kindLabel(el.kind) : "item";
    kinds.set(label, (kinds.get(label) ?? 0) + 1);
  }
  return [...kinds.entries()]
    .map(([label, count]) => `${count} ${label}${count === 1 ? "" : "s"}`)
    .join(", ");
}
