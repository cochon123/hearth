import { type ReactElement, type RefObject } from "react";

interface StableNodeCache<T> {
  items: Map<string, { value: T; node: ReactElement }>;
}

export function createStableNodeCache<T>(): StableNodeCache<T> {
  return { items: new Map() };
}

function resolveCache<T>(
  cache: RefObject<StableNodeCache<T> | null> | StableNodeCache<T>,
): StableNodeCache<T> {
  if ("items" in cache) return cache;
  cache.current ??= createStableNodeCache<T>();
  return cache.current;
}

/** Reuse previous React elements when `same` says the source value did not change. */
export function stableKeyedNodes<T>(
  cache: RefObject<StableNodeCache<T> | null> | StableNodeCache<T>,
  items: readonly T[],
  keyOf: (item: T) => string,
  render: (item: T) => ReactElement,
  same: (prev: T, next: T) => boolean = Object.is,
): ReactElement[] {
  const store = resolveCache(cache);
  const next = new Map<string, { value: T; node: ReactElement }>();
  const nodes: ReactElement[] = [];
  for (const item of items) {
    const key = keyOf(item);
    const prev = store.items.get(key);
    const node = prev && same(prev.value, item) ? prev.node : render(item);
    next.set(key, { value: item, node });
    nodes.push(node);
  }
  store.items = next;
  return nodes;
}
