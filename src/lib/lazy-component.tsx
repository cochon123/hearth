"use client";

import { lazy, Suspense, type ComponentProps, type ComponentType, type ReactNode } from "react";

/**
 * A component loaded on first use, in a chunk of its own, with `fallback` shown while it loads.
 * The studio only runs in a browser, so there is nothing to render on a server.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the props are whatever the loaded component takes
export function lazyComponent<C extends ComponentType<any>>(load: () => Promise<{ default: C }>, fallback: ReactNode = null): C {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Loaded = lazy(load) as unknown as ComponentType<any>;
  function LazyComponent(props: ComponentProps<C>) {
    return (
      <Suspense fallback={fallback}>
        <Loaded {...props} />
      </Suspense>
    );
  }
  return LazyComponent as unknown as C;
}
