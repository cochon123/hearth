import { describe, expect, it } from "vitest";
import type { UserInputPart } from "@/agent/contracts";
import {
  encodeMessageClipboard,
  messageClipboardText,
  MESSAGE_CLIPBOARD_MIME,
  readMessageClipboard,
} from "./message-clipboard";

const parts: UserInputPart[] = [
  { type: "image", dataUrl: "data:image/png;base64,QUJD", name: "roof.png", mime: "image/png", bytes: 3 },
  { type: "text", text: "Remove this " },
  { type: "image", dataUrl: "data:image/jpeg;base64,REVG", name: "stair.jpg", mime: "image/jpeg", bytes: 3, inline: true },
  { type: "text", text: " near " },
  { type: "mention", kind: "room", ids: ["r1"], label: "Kitchen" },
];

function clipboard(flavors: Record<string, string>): Pick<DataTransfer, "getData"> {
  return { getData: (type: string) => flavors[type] ?? "" };
}

describe("message clipboard", () => {
  it("names placed pictures in the plain words", () => {
    expect(messageClipboardText(parts)).toBe("Remove this [stair.jpg] near Kitchen");
  });

  it("brings the whole message back from the HTML flavor", () => {
    const encoded = encodeMessageClipboard(parts);
    // Windows line endings and the browser's fragment wrapper must not matter.
    const html = `<html><body><!--StartFragment-->${encoded.html}<!--EndFragment--></body></html>`;
    expect(readMessageClipboard(clipboard({ "text/plain": `${encoded.text}\r\n`, "text/html": html }))).toEqual(parts);
  });

  it("prefers the custom flavor when the same window copied it", () => {
    const encoded = encodeMessageClipboard(parts);
    expect(readMessageClipboard(clipboard({ "text/plain": encoded.text, [MESSAGE_CLIPBOARD_MIME]: encoded.json }))).toEqual(parts);
  });

  it("ignores a message whose words no longer match the pasted text", () => {
    const encoded = encodeMessageClipboard(parts);
    expect(readMessageClipboard(clipboard({ "text/plain": "something else", "text/html": encoded.html }))).toBeNull();
  });

  it("rejects pictures that are not image data", () => {
    const tampered = [{ ...parts[0], dataUrl: "javascript:alert(1)" }] as UserInputPart[];
    const encoded = encodeMessageClipboard(tampered);
    expect(readMessageClipboard(clipboard({ "text/html": encoded.html }))).toBeNull();
  });
});
