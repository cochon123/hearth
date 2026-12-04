import type { UserInputPart } from "@/agent/contracts";
import { isId } from "@/core/ids";

export type MentionKind = Extract<UserInputPart, { type: "mention" }>["kind"];
export type MentionTone = MentionKind | "electrical" | "plumbing" | "hvac" | "furnishings" | "structure";

const ID_LIST = /[a-z][a-z0-9_]*_[a-z0-9]+(?:,[a-z][a-z0-9_]*_[a-z0-9]+)*/i;
const FLATTENED_MENTION = new RegExp(String.raw`@([^\n@]+?)\s*\((${ID_LIST.source})\)`, "gi");

const PREFIX_SYSTEM: Record<string, MentionTone> = {
  eldev: "electrical",
  elpanel: "electrical",
  elcirc: "electrical",
  elwire: "electrical",
  pfix: "plumbing",
  prun: "plumbing",
  pstack: "plumbing",
  hvac_eq: "hvac",
  hvac_reg: "hvac",
  hvac_duct: "hvac",
  hvac_stat: "hvac",
  hvac_zone: "hvac",
  furn: "furnishings",
  beam: "structure",
  post: "structure",
};

export function mentionIdPrefix(id: string): string {
  const index = id.lastIndexOf("_");
  return index > 0 ? id.slice(0, index) : id;
}

export function mentionKindFromIds(ids: readonly string[], fallback: MentionKind = "element"): MentionKind {
  if (ids.length === 0) return fallback;
  if (ids.every((id) => mentionIdPrefix(id) === "lvl")) return "level";
  if (ids.every((id) => mentionIdPrefix(id) === "room")) return "room";
  if (ids.length > 1) return "selection";
  return fallback === "selection" ? "selection" : "element";
}

export function mentionToneFromIds(ids: readonly string[], kind: MentionKind): MentionTone {
  const prefix = mentionIdPrefix(ids[0] ?? "");
  return PREFIX_SYSTEM[prefix] ?? kind;
}

/** Short chip copy: no @, no raw ids, no trailing "selected". */
export function mentionChipLabel(label: string): string {
  let next = label.trim().replace(/^@+/, "");
  next = next.replace(new RegExp(String.raw`\s*\((${ID_LIST.source})\)\s*$`, "i"), "");
  next = next.replace(/\s+selected$/i, "").trim();
  next = next.replace(/^(\d+)\s+/, (_, count: string) => (count === "1" ? "" : `${count} `));
  return next || "Selection";
}

function parseFlattenedMentionIds(raw: string): string[] {
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter((id) => isId(id));
}

export function hydrateMentionParts(parts: readonly UserInputPart[]): UserInputPart[] {
  const out: UserInputPart[] = [];
  for (const part of parts) {
    if (part.type !== "text") {
      out.push(part);
      continue;
    }
    out.push(...splitFlattenedMentions(part.text));
  }
  return mergeAdjacentText(out);
}

function splitFlattenedMentions(text: string): UserInputPart[] {
  const parts: UserInputPart[] = [];
  const matcher = new RegExp(FLATTENED_MENTION.source, "gi");
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(text))) {
    const start = match.index;
    if (start > cursor) {
      parts.push({ type: "text", text: text.slice(cursor, start) });
    }
    const ids = parseFlattenedMentionIds(match[2] ?? "");
    const label = mentionChipLabel(match[1] ?? "");
    if (ids.length === 0) {
      parts.push({ type: "text", text: match[0] ?? "" });
    } else {
      parts.push({
        type: "mention",
        kind: mentionKindFromIds(ids, /selected/i.test(match[1] ?? "") ? "selection" : "element"),
        ids,
        label,
      });
    }
    cursor = start + (match[0]?.length ?? 0);
  }
  if (cursor < text.length) parts.push({ type: "text", text: text.slice(cursor) });
  return parts.length > 0 ? parts : [{ type: "text", text }];
}

function mergeAdjacentText(parts: UserInputPart[]): UserInputPart[] {
  const out: UserInputPart[] = [];
  for (const part of parts) {
    if (part.type === "text" && !part.text) continue;
    const prev = out[out.length - 1];
    if (part.type === "text" && prev?.type === "text") {
      prev.text += part.text;
      continue;
    }
    out.push(part.type === "text" ? { ...part } : part);
  }
  return out;
}
