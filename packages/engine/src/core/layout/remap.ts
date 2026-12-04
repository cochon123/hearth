import { ELEMENT_REF_FIELDS } from "../model/geometry-fields";
import type { HouseElement } from "../model/elements";

const REF_FIELDS = [...ELEMENT_REF_FIELDS, "hostId"] as const;

export function remapElement(el: HouseElement, idMap: ReadonlyMap<string, string>): HouseElement {
  const rec = el as unknown as Record<string, unknown>;
  let changed = false;
  const next: Record<string, unknown> = { ...rec };
  for (const field of REF_FIELDS) {
    const val = rec[field];
    if (typeof val === "string" && idMap.has(val)) {
      next[field] = idMap.get(val);
      changed = true;
    } else if (Array.isArray(val)) {
      const mapped = val.map((item) => (typeof item === "string" && idMap.has(item) ? idMap.get(item)! : item));
      if (mapped.some((item, i) => item !== val[i])) {
        next[field] = mapped;
        changed = true;
      }
    }
  }
  return changed ? (next as unknown as HouseElement) : el;
}

/** True when a copied ref still points at a source that was also copied on this occurrence. */
export function remapFailed(source: HouseElement, copy: HouseElement, idMap: ReadonlyMap<string, string>): boolean {
  const src = source as unknown as Record<string, unknown>;
  const dst = copy as unknown as Record<string, unknown>;
  for (const field of REF_FIELDS) {
    const original = src[field];
    if (typeof original === "string" && idMap.has(original) && dst[field] !== idMap.get(original)) {
      return true;
    }
    if (Array.isArray(original)) {
      const next = dst[field];
      if (!Array.isArray(next)) return true;
      for (let i = 0; i < original.length; i += 1) {
        const item = original[i];
        if (typeof item === "string" && idMap.has(item) && next[i] !== idMap.get(item)) return true;
      }
    }
  }
  return false;
}
