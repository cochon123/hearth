/** Per-element hide is view state. Renderers and hit tests skip these ids. */

export function visibleOf<T extends { id: string }>(
  items: readonly T[],
  hidden?: ReadonlySet<string> | null,
): T[] {
  if (!hidden || hidden.size === 0) return items as T[];
  return items.filter((item) => !hidden.has(item.id));
}
