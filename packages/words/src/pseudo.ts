/**
 * The pseudo-locale (`qps`): every message comes out wrapped and accented, `⟦Ŵàłł⟧`. A run of the studio in it shows at once any sentence that did not come from the tables: its letters stand outside
 * the brackets. Placeholders are kept as they are, so a name or a number given to a message stays readable inside it.
 */
import type { CompiledMessage, CompiledPart } from "./types";

export const PSEUDO_OPEN = "⟦";
export const PSEUDO_CLOSE = "⟧";

const ACCENTED: Record<string, string> = {
  a: "à", b: "ƀ", c: "ç", d: "ð", e: "é", f: "ƒ", g: "ĝ", h: "ĥ", i: "î", j: "ĵ", k: "ķ", l: "ł", m: "ɱ", n: "ñ", o: "ö", p: "þ", q: "ǫ", r: "ŕ", s: "š", t: "ţ", u: "û", v: "ṽ", w: "ŵ", x: "ẋ", y: "ý", z: "ž",
  A: "À", B: "Ɓ", C: "Ç", D: "Ð", E: "É", F: "Ƒ", G: "Ĝ", H: "Ĥ", I: "Î", J: "Ĵ", K: "Ķ", L: "Ł", M: "Ṁ", N: "Ñ", O: "Ö", P: "Þ", Q: "Ǫ", R: "Ŕ", S: "Š", T: "Ţ", U: "Û", V: "Ṽ", W: "Ŵ", X: "Ẋ", Y: "Ý", Z: "Ž",
};

/** Text with its letters accented. */
export function accent(text: string): string {
  return text.replace(/[A-Za-z]/g, (c) => ACCENTED[c] ?? c);
}

function part(p: CompiledPart): CompiledPart {
  if (typeof p === "string") return accent(p);
  const [name, format, options] = p;
  if (!options || (format !== "plural" && format !== "select" && format !== "selectordinal")) return p;
  const branches: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) branches[key] = typeof value === "string" ? accent(value) : Array.isArray(value) ? (value as CompiledPart[]).map(part) : value;
  return [name, format, branches];
}

/** A compiled message in the pseudo-locale: accented, and wrapped once. */
export function pseudoMessage(message: CompiledMessage): CompiledMessage {
  if (typeof message === "string") return `${PSEUDO_OPEN}${accent(message)}${PSEUDO_CLOSE}`;
  return [PSEUDO_OPEN, ...message.map(part), PSEUDO_CLOSE];
}

/** Whether a text a person reads came from the tables in the pseudo-locale: every letter of it is inside the brackets. Returns the letters outside them, or null. */
export function outsideTables(text: string): string | null {
  let depth = 0;
  let outside = "";
  for (const c of text) {
    if (c === PSEUDO_OPEN) depth += 1;
    else if (c === PSEUDO_CLOSE) depth = Math.max(0, depth - 1);
    else if (depth === 0 && /\p{L}/u.test(c)) outside += c;
  }
  return outside ? outside : null;
}
