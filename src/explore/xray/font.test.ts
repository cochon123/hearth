import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { glyphSafeText } from "./font";

// Read the shipped TrueType cmap rather than mirroring the renderer's range list.
function glyphLookup(font: Buffer): (codePoint: number) => boolean {
  const count = font.readUInt16BE(4);
  let cmap = 0;
  for (let i = 0; i < count; i++) {
    const entry = 12 + i * 16;
    if (font.toString("ascii", entry, entry + 4) === "cmap") cmap = font.readUInt32BE(entry + 8);
  }
  if (!cmap) throw new Error("Font has no cmap");
  const subtables = font.readUInt16BE(cmap + 2);
  for (let i = 0; i < subtables; i++) {
    const table = cmap + font.readUInt32BE(cmap + 4 + i * 8 + 4);
    if (font.readUInt16BE(table) !== 4) continue;
    const segments = font.readUInt16BE(table + 6) / 2;
    const ends = table + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const offsets = deltas + segments * 2;
    return (codePoint) => {
      for (let j = 0; j < segments; j++) {
        const start = font.readUInt16BE(starts + j * 2);
        const end = font.readUInt16BE(ends + j * 2);
        if (codePoint < start || codePoint > end) continue;
        const delta = font.readInt16BE(deltas + j * 2);
        const offset = font.readUInt16BE(offsets + j * 2);
        if (!offset) return ((codePoint + delta) & 65535) !== 0;
        const glyph = font.readUInt16BE(offsets + j * 2 + offset + (codePoint - start) * 2);
        return glyph !== 0 && ((glyph + delta) & 65535) !== 0;
      }
      return false;
    };
  }
  throw new Error("Font has no BMP cmap");
}

describe("local SDF font coverage", () => {
  it("only sends supported glyphs to Troika, preventing its remote Unicode fallback", () => {
    const hasGlyph = glyphLookup(readFileSync("public/fonts/geist-regular.ttf"));
    // Exercise every BMP character, including combining marks and non-Latin names.
    const source = Array.from({ length: 65536 }, (_, index) => String.fromCharCode(index)).join("");
    for (const character of glyphSafeText(source)) {
      if (character === "\n" || character === "\r") continue;
      expect(hasGlyph(character.codePointAt(0)!)).toBe(true);
    }
    expect(hasGlyph("²".codePointAt(0)!)).toBe(true);
    expect(hasGlyph("壁".codePointAt(0)!)).toBe(false);
  });
});
