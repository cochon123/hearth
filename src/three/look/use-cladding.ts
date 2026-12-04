"use client";

import { useEffect, useMemo, useState } from "react";
import type { Material } from "three";
import { useThree } from "@react-three/fiber";
import { materialKeyString, type ExploreMaterialKey } from "@/explore/contracts";
import { claddingLibrary, type CladdingLibrary } from "@hearth/look";

/**
 * Materials for the outside of the house. Returns null until the library is
 * loaded, so the first frames draw the plain walls; textures then arrive in
 * place and ask for one more frame. Pass a stable key list (memoized).
 */
export function useCladding(keys: readonly ExploreMaterialKey[]): ((key: ExploreMaterialKey) => Material) | null {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const [library, setLibrary] = useState<CladdingLibrary | null>(null);
  const wanted = keys.length > 0;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void claddingLibrary(gl).then((lib) => {
      if (live) setLibrary(lib);
    });
    return () => {
      live = false;
    };
  }, [gl, wanted]);
  const signature = useMemo(() => keys.map(materialKeyString).sort().join(","), [keys]);
  useEffect(() => {
    if (!library || !wanted) return;
    let live = true;
    void library.prepare(keys).then(() => {
      if (live) invalidate();
    }, () => undefined);
    return () => {
      live = false;
    };
    // `signature` stands for the list's contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library, wanted, signature, invalidate]);
  return useMemo(() => (library ? (key: ExploreMaterialKey) => library.get(key) : null), [library]);
}
