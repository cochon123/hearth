/**
 * Geist is shipped with the app. Troika falls back to a public font host
 * when a character is missing, so anything outside this face is replaced
 * before it reaches the renderer.
 */

export const EXPLORE_FONT_URL = "/fonts/geist-regular.ttf";

/** Compact cmap of Geist Regular: hex ranges, inclusive. */
const GEIST_RANGES =
  "20-7e,a0-ac,ae-113,116-12b,12e-137,139-13e,141-148,14a-14d,150-17e,18f,192,1a0-1a1,1af-1b0,1cd-1ce,1e4-1e9,218-21b,237,259,2b9,2bc,2c6-2c8,2d8-2dd,300-304,306-30c,312,31b,323,326-328,335-338,39b,3a9,3bb-3bc,3c0,3c9,400-45f,462-463,46a-46b,472-475,490-493,496-497,49a-49b,4a2-4a3,4ae-4b3,4b6-4b7,4ba-4bb,4c0,4cf,4d8-4d9,4e2-4e3,4e8-4e9,4ee-4ef,e3f,1e20-1e21,1e80-1e85,1e9e,1ea0-1ef9,2013-2014,2018-201a,201c-201e,2020-2022,2026,2030,2032-2033,2039-203a,2044,2070,2074-2079,2080-2089,20aa,20ac,20b1,20b4,20b9,20bd,2116-2117,2122,2153-2155,215b-215e,2190-2199,219d,21a9-21aa,21b0-21b1,21b3-21b5,21e4-21e5,21e7,2202,2206,220f,2211-2212,221a,221e,222b,2236,2248,2260,2264-2265,2460-2468,24ea,24ff,25b2-25b3,25b6-25b7,25bc-25bd,25c0-25c1,25ca-25cc,25cf,2639-263a,2776-277e,3003,301c,a78b-a78c,f8ff,fb01-fb02";

const RANGES: readonly (readonly [number, number])[] = GEIST_RANGES.split(",").map((part) => {
  const [start, end] = part.split("-");
  const lo = Number.parseInt(start!, 16);
  const hi = end ? Number.parseInt(end, 16) : lo;
  return [lo, hi] as const;
});

function geistHas(codePoint: number): boolean {
  let lo = 0;
  let hi = RANGES.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const range = RANGES[mid]!;
    if (codePoint < range[0]) hi = mid - 1;
    else if (codePoint > range[1]) lo = mid + 1;
    else return true;
  }
  return false;
}

/** Keep letters the local face can draw. Missing marks become question marks, without a remote fallback. */
export function glyphSafeText(text: string): string {
  let out = "";
  for (const ch of text) {
    const codePoint = ch.codePointAt(0);
    if (codePoint === undefined) continue;
    if (geistHas(codePoint) || ch === "\n" || ch === "\r") out += ch;
    else if (/\s/u.test(ch)) out += " ";
    else out += "?";
  }
  return out.trim();
}
