import type { UserInputPart } from "@/agent/contracts";
import type { MentionItem } from "@/editor/ai/suggestions";

export type ComposerTriggerKind = "mention" | "slash";

interface ComposerTrigger {
  kind: ComposerTriggerKind;
  query: string;
  rangeStart: number;
  rangeEnd: number;
}

export function detectComposerTrigger(text: string, cursorInput: number): ComposerTrigger | null {
  const cursor = clampCursor(text, cursorInput);
  const lineStart = text.lastIndexOf("\n", Math.max(0, cursor - 1)) + 1;
  const linePrefix = text.slice(lineStart, cursor);

  if (linePrefix.startsWith("/")) {
    const commandMatch = /^\/(\S*)$/.exec(linePrefix);
    if (commandMatch) {
      return {
        kind: "slash",
        query: commandMatch[1] ?? "",
        rangeStart: lineStart,
        rangeEnd: cursor,
      };
    }
  }

  const tokenStart = tokenStartForCursor(text, cursor);
  const token = text.slice(tokenStart, cursor);
  if (!token.startsWith("@")) return null;
  return {
    kind: "mention",
    query: token.slice(1),
    rangeStart: tokenStart,
    rangeEnd: cursor,
  };
}

export function replaceTextRange(
  text: string,
  rangeStart: number,
  rangeEnd: number,
  replacement: string,
): { text: string; cursor: number } {
  const safeStart = Math.max(0, Math.min(text.length, rangeStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, rangeEnd));
  const nextText = `${text.slice(0, safeStart)}${replacement}${text.slice(safeEnd)}`;
  return { text: nextText, cursor: safeStart + replacement.length };
}

export type ComposerDocNode =
  | { type: "text"; text: string }
  | { type: "mention"; kind: MentionItem["kind"]; ids: string[]; label: string }
  | { type: "image"; id: string; name: string; bytes: number };

type ImagePart = Extract<UserInputPart, { type: "image" }>;

/** Whether the prompt says anything in words; pictures and mentions alone do not count. */
export function composerDocHasProse(nodes: ReadonlyArray<ComposerDocNode>): boolean {
  return nodes.some((node) => node.type === "text" && node.text.trim().length > 0);
}

/** The prompt as words only, for recalling earlier messages. */
export function composerDocProse(nodes: ReadonlyArray<ComposerDocNode>): string {
  return nodes
    .map((node) => (node.type === "text" ? node.text : node.type === "mention" ? `@${node.label}` : ""))
    .join("");
}

function serializeComposerDoc(
  nodes: ReadonlyArray<ComposerDocNode>,
  images: ReadonlyArray<ImagePart & { id?: string }> = [],
  selection?: { ids: string[]; label: string } | null,
): UserInputPart[] {
  const parts: UserInputPart[] = [];
  const placed = new Set<string>();
  let textBuf = "";
  const flushText = () => {
    if (!textBuf) return;
    parts.push({ type: "text", text: textBuf });
    textBuf = "";
  };
  for (const node of nodes) {
    if (node.type === "text") {
      textBuf += node.text;
      continue;
    }
    if (node.type === "image") {
      // A picture shows once, where it is first placed; a chip for a removed picture says nothing.
      const image = images.find((candidate) => candidate.id === node.id);
      if (!image || placed.has(node.id)) continue;
      placed.add(node.id);
      flushText();
      parts.push(imagePart(image, true));
      continue;
    }
    flushText();
    parts.push({ type: "mention", kind: node.kind, ids: node.ids, label: node.label });
  }
  flushText();
  if (selection && selection.ids.length > 0) {
    const already = parts.some(
      (part) => part.type === "mention" && part.kind === "selection",
    );
    if (!already) {
      parts.unshift({
        type: "mention",
        kind: "selection",
        ids: selection.ids,
        label: selection.label,
      });
    }
  }
  for (const image of images) {
    if (!image.id || !placed.has(image.id)) parts.push(imagePart(image, false));
  }
  return parts.filter((part) => part.type !== "text" || part.text.trim().length > 0 || images.length > 0);
}

function imagePart(image: ImagePart, inline: boolean): ImagePart {
  return {
    type: "image",
    dataUrl: image.dataUrl,
    name: image.name,
    mime: image.mime,
    bytes: image.bytes,
    ...(inline ? { inline: true } : {}),
  };
}

function collapseEmptyText(parts: UserInputPart[]): UserInputPart[] {
  const hasNonText = parts.some((part) => part.type !== "text");
  return parts.filter((part, index) => {
    if (part.type !== "text") return true;
    return part.text.trim().length > 0 || !hasNonText || (index > 0 && index < parts.length - 1);
  });
}

export function serializeComposerDocClean(
  nodes: ReadonlyArray<ComposerDocNode>,
  images: ReadonlyArray<ImagePart & { id?: string }> = [],
  selection?: { ids: string[]; label: string } | null,
): UserInputPart[] {
  return collapseEmptyText(serializeComposerDoc(nodes, images, selection));
}

export function composerHasSendableContent(input: {
  text: string;
  mentionCount?: number;
  imageCount?: number;
}): boolean {
  return input.text.trim().length > 0 || (input.mentionCount ?? 0) > 0 || (input.imageCount ?? 0) > 0;
}

function clampCursor(text: string, cursor: number): number {
  if (!Number.isFinite(cursor)) return text.length;
  return Math.max(0, Math.min(text.length, Math.floor(cursor)));
}

function isWhitespace(char: string): boolean {
  return char === " " || char === "\n" || char === "\t" || char === "\r";
}

function tokenStartForCursor(text: string, cursor: number): number {
  let index = cursor - 1;
  while (index >= 0 && !isWhitespace(text[index] ?? "")) {
    index -= 1;
  }
  return index + 1;
}

export function wrapExpandedImageIndex(index: number, imageCount: number): number {
  return imageCount > 0 ? ((index % imageCount) + imageCount) % imageCount : 0;
}
