"use client";

import { useEffect, useState } from "react";
import type { LookId } from "../contracts";
import { lookPreview } from "../textures";

/** Previews are small and the same few are asked for again and again, so keep them. */
const cache = new Map<string, Promise<string | null>>();
const settled = new Map<string, string | null>();

function keyOf(look: LookId, color: string | undefined, size: number): string {
  return `${look}|${color?.toLowerCase() ?? ""}|${size}`;
}

/** Start making a preview without waiting for it; shared by every picker that shows this look. */
export function loadLookPreview(look: LookId, color?: string, size = 96): Promise<string | null> {
  const key = keyOf(look, color, size);
  let pending = cache.get(key);
  if (!pending) {
    pending = lookPreview(look, color, size)
      .catch(() => null)
      .then((url) => {
        settled.set(key, url);
        return url;
      });
    cache.set(key, pending);
  }
  return pending;
}

/** The look's texture picture, or null while it is being made. */
export function useLookPreview(look: LookId, color?: string, size = 96): string | null {
  const key = keyOf(look, color, size);
  const [url, setUrl] = useState<string | null>(() => settled.get(key) ?? null);
  useEffect(() => {
    let live = true;
    void loadLookPreview(look, color, size).then((next) => {
      if (live) setUrl(next);
    });
    return () => {
      live = false;
    };
  }, [look, color, size]);
  return settled.get(key) ?? url;
}
