import type { UserInputPart } from "@/agent/contracts";
import { HEARTH_DEFAULT_MODEL } from "./codex-home";

export const TITLE_MODEL = HEARTH_DEFAULT_MODEL;
export const TITLE_EFFORT = "medium";
export const TITLE_SERVICE_TIER = "fast";
export const TITLE_TIMEOUT_MS = 45_000;

export const TITLE_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: { title: { type: "string" } },
  required: ["title"],
} as const;

export const TITLE_DEVELOPER_INSTRUCTIONS =
  "Reply with a 3–6 word title for this house conversation. Name the design change or question. Do not repeat the house or folder name. No quotes or trailing punctuation.";

const MAX_TITLE_CHARS = 80;
const MAX_PROMPT_CHARS = 8_000;

export function textFromParts(parts: UserInputPart[]): string {
  const chunks: string[] = [];
  for (const part of parts) {
    if (part.type === "text") {
      const text = part.text.trim();
      if (text) chunks.push(text);
    } else if (part.type === "image") {
      chunks.push("The person attached a photo.");
    } else if (part.type === "file") {
      chunks.push(`The person attached ${part.name}.`);
    } else {
      chunks.push(part.label);
    }
  }
  return chunks.join("\n").slice(0, MAX_PROMPT_CHARS);
}

export function buildTitlePrompt(message: string): string {
  const body = message.trim() || "The person started a house conversation.";
  return [
    "Generate a title that will help the person recognize this house conversation later.",
    "3–6 words, fewer than 40 characters.",
    "Use a compact noun phrase or clear action phrase.",
    "Name the design change or question, not the house.",
    "Do not copy the person's message.",
    "",
    "Person's message:",
    body,
  ].join("\n");
}

function sanitizeThreadTitle(raw: string): string | null {
  const line = raw
    .trim()
    .split(/\r?\n/g)[0]
    ?.trim()
    .replace(/^['"`]+|['"`]+$/g, "")
    .replace(/[.?!,:;]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!line) return null;
  if (line.length <= MAX_TITLE_CHARS) return line;
  return `${line.slice(0, MAX_TITLE_CHARS - 3).trimEnd()}...`;
}

export function parseGeneratedTitle(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object" && "title" in parsed) {
      const title = (parsed as { title: unknown }).title;
      if (typeof title === "string") candidate = title;
    }
  } catch {
    const match = trimmed.match(/"title"\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (match?.[1]) candidate = match[1].replace(/\\"/g, '"');
  }
  return sanitizeThreadTitle(candidate);
}

/**
 * A title made of the person's own first words, for a conversation no AI named (none is connected, or it took too long, or it failed): up to six words, no more than 40 characters, the first letter capital. It
 * uses only what the person wrote; it says nothing technical, and it is never empty for a request that has words in it.
 */
export function titleFromFirstWords(message: string): string | null {
  const words = message.replace(/[`*_#>\[\]{}()"]/g, " ").split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  let title = "";
  for (const word of words.slice(0, 6)) {
    const next = title ? `${title} ${word}` : word;
    if (next.length > 40) break;
    title = next;
  }
  if (!title) title = words[0]!.slice(0, 40);
  title = title.replace(/[.?!,:;]+$/g, "");
  return title ? `${title[0]!.toUpperCase()}${title.slice(1)}` : null;
}

export function titleFromCollectedTexts(texts: readonly string[]): string | null {
  for (let i = texts.length - 1; i >= 0; i--) {
    const title = parseGeneratedTitle(texts[i] ?? "");
    if (title) return title;
  }
  return null;
}
