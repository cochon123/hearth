import { canonical } from "./document";

/** FNV-1a, 64 bits, over the canonical text. A checksum for the history, not a security measure. */
export function digestText(text: string): string {
  // BigInt values are built with BigInt(): the repo's root config targets ES2017, which has the type but not the literal syntax.
  const prime = BigInt("0x100000001b3");
  const mask = BigInt("0xffffffffffffffff");
  let h = BigInt("0xcbf29ce484222325");
  const bytes = new TextEncoder().encode(text);
  for (const b of bytes) {
    h ^= BigInt(b);
    h = (h * prime) & mask;
  }
  return h.toString(16).padStart(16, "0");
}

/** Every number in a digested value is an integer: what is stored is integers (tenths of a millimetre, permille, whole degrees), never a float. */
function assertIntegers(value: unknown, path: string): void {
  if (typeof value === "number") {
    if (!Number.isInteger(value)) throw new Error(`a digest covers stored integers only: ${path} is ${value}`);
  } else if (Array.isArray(value)) value.forEach((v, i) => assertIntegers(v, `${path}[${i}]`));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) assertIntegers(v, `${path}.${k}`);
}

export const digest = (value: unknown): string => {
  assertIntegers(value, "$");
  return digestText(canonical(value));
};
