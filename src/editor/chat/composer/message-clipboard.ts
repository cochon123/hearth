import { z } from "zod";
import type { UserInputPart } from "@/agent/contracts";

/**
 * A copied message keeps its pictures: the readable words go out as plain text, and the
 * whole message rides along so pasting it back into Hearth rebuilds the same chips and
 * pictures. HTML is the flavor every clipboard keeps, so the message lives in an attribute
 * there; the custom type only survives copies made inside the same window.
 */
export const MESSAGE_CLIPBOARD_MIME = "application/x-hearth-message+json";
const HTML_ATTRIBUTE = "data-hearth-message";
const MAX_PAYLOAD_CHARS = 128 * 1024 * 1024;

const imageDataUrl = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

const clipboardPart = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("image"),
    dataUrl: z.string().regex(imageDataUrl),
    name: z.string().max(512),
    mime: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
    bytes: z.number().nonnegative(),
    inline: z.boolean().optional(),
  }),
  z.object({ type: z.literal("file"), name: z.string().max(512), path: z.string().max(4096), bytes: z.number().nonnegative() }),
  z.object({
    type: z.literal("mention"),
    kind: z.enum(["element", "room", "level", "selection"]),
    ids: z.array(z.string()).max(1000),
    label: z.string().max(512),
  }),
]);

const clipboardPayload = z.object({
  v: z.literal(1),
  text: z.string(),
  parts: z.array(clipboardPart).max(500),
});

type ClipboardPayload = z.infer<typeof clipboardPayload>;

/** The words of a message as someone would read them, with pictures named where they sit. */
export function messageClipboardText(parts: ReadonlyArray<UserInputPart>): string {
  return parts
    .map((part) => {
      if (part.type === "text") return part.text;
      if (part.type === "mention") return part.label;
      if (part.type === "file") return part.name;
      return part.inline ? `[${part.name}]` : "";
    })
    .join("")
    .trim();
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function encodeMessageClipboard(parts: ReadonlyArray<UserInputPart>): {
  text: string;
  json: string;
  html: string;
} {
  const text = messageClipboardText(parts);
  const payload: ClipboardPayload = { v: 1, text, parts: parts.map((part) => ({ ...part })) };
  const json = JSON.stringify(payload);
  const html = `<div ${HTML_ATTRIBUTE}="${encodeURIComponent(json)}" style="white-space:pre-wrap">${escapeHtml(text)}</div>`;
  return { text, json, html };
}

/** Whether a message is worth carrying beyond its words. */
export function messageNeedsRichClipboard(parts: ReadonlyArray<UserInputPart>): boolean {
  return parts.some((part) => part.type !== "text");
}

/** For copy and cut events, where the clipboard can be written synchronously. */
export function setMessageClipboardData(data: DataTransfer, parts: ReadonlyArray<UserInputPart>): void {
  const encoded = encodeMessageClipboard(parts);
  data.setData("text/plain", encoded.text);
  data.setData("text/html", encoded.html);
  try {
    data.setData(MESSAGE_CLIPBOARD_MIME, encoded.json);
  } catch {
    // Some engines refuse custom types; the HTML flavor still carries the message.
  }
}

function copyMessageWithEvent(parts: ReadonlyArray<UserInputPart>, text: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") return false;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.setAttribute("aria-hidden", "true");
  field.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  const focused = document.activeElement;
  const selection = window.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
  let wroteMessage = false;
  field.addEventListener("copy", (event) => {
    if (!event.clipboardData) return;
    setMessageClipboardData(event.clipboardData, parts);
    event.preventDefault();
    wroteMessage = true;
  });
  document.body.append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    return document.execCommand("copy") && wroteMessage;
  } catch {
    return false;
  } finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    if (selection && ranges.length) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
    }
  }
}

/** Copy buttons keep the HTML payload even on browsers without the async clipboard API. */
export async function writeMessageToClipboard(parts: ReadonlyArray<UserInputPart>): Promise<void> {
  const encoded = encodeMessageClipboard(parts);
  if (
    messageNeedsRichClipboard(parts) &&
    typeof ClipboardItem !== "undefined" &&
    typeof navigator.clipboard?.write === "function"
  ) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([encoded.text], { type: "text/plain" }),
          "text/html": new Blob([encoded.html], { type: "text/html" }),
        }),
      ]);
      return;
    } catch {
      // Older browsers and plain HTTP pages can still carry pictures through a copy event.
    }
  }
  if (messageNeedsRichClipboard(parts) && copyMessageWithEvent(parts, encoded.text)) return;
  if (typeof navigator.clipboard?.writeText !== "function") {
    if (copyMessageWithEvent(parts, encoded.text)) return;
    throw new Error("Could not copy this message.");
  }
  await navigator.clipboard.writeText(encoded.text);
}

function sameWords(a: string, b: string): boolean {
  const normalize = (value: string) => value.replace(/\r\n?/g, "\n").replace(/ /g, " ").trim();
  return normalize(a) === normalize(b);
}

function decodePayload(raw: string): ClipboardPayload | null {
  if (!raw || raw.length > MAX_PAYLOAD_CHARS) return null;
  try {
    const parsed = clipboardPayload.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function payloadFromHtml(html: string): ClipboardPayload | null {
  if (!html || html.length > MAX_PAYLOAD_CHARS * 3) return null;
  const encoded = new RegExp(`${HTML_ATTRIBUTE}=["']([^"']+)["']`).exec(html)?.[1];
  if (!encoded) return null;
  try {
    return decodePayload(decodeURIComponent(encoded));
  } catch {
    return null;
  }
}

/**
 * A Hearth message on the clipboard, or null. Clipboard data is untrusted: anything that is
 * not a well-formed message, or whose words no longer match what is being pasted, is ignored.
 */
export function readMessageClipboard(data: Pick<DataTransfer, "getData"> | null): UserInputPart[] | null {
  if (!data) return null;
  const payload = decodePayload(data.getData(MESSAGE_CLIPBOARD_MIME)) ?? payloadFromHtml(data.getData("text/html"));
  if (!payload) return null;
  const plain = data.getData("text/plain");
  if (plain && !sameWords(plain, payload.text)) return null;
  return payload.parts as UserInputPart[];
}
