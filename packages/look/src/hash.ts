/**
 * Stable 0–1 roll from a name. What goes where in a house (a pillow count, which
 * shelf gets a gap) must not change between visits.
 */
export function unitHash(id: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}
