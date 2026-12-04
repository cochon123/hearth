"use client";

import { useState } from "react";

/** A value that follows `value` but can be nudged while the person drags, until the real one changes. */
export function useLiveValue<T>(value: T): readonly [T, (next: T) => void] {
  const [state, setState] = useState({ source: value, shown: value });
  const shown = state.source === value ? state.shown : value;
  if (state.source !== value) setState({ source: value, shown: value });
  return [shown, (next: T) => setState({ source: value, shown: next })] as const;
}
