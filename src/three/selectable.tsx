"use client";

import { createContext, useCallback, useContext, useSyncExternalStore, type ReactNode } from "react";
import { scheduleHoverCommit } from "./hover-coalesce";

/**
 * Keep this module free of `@/editor/store` and `@/three/meshes`.
 * System `render3D` files import it; a static store import here would
 * cycle `registry → system → selectable → store → sample → registry`
 * and leave `SYSTEM_MODULES` undefined at init.
 */
export type SelectableActions = {
  openElementMenu: (id: string, x: number, y: number) => void;
  beginElementMenu: (id: string, x: number, y: number) => void;
  finishElementMenu: (x: number, y: number) => void;
};

const SelectableActionsCtx = createContext<SelectableActions>({
  openElementMenu: () => undefined,
  beginElementMenu: () => undefined,
  finishElementMenu: () => undefined,
});

export function useSelectableActions(): SelectableActions {
  return useContext(SelectableActionsCtx);
}

export function SelectableActionsProvider({
  value,
  children,
}: {
  value: SelectableActions;
  children: ReactNode;
}) {
  return <SelectableActionsCtx.Provider value={value}>{children}</SelectableActionsCtx.Provider>;
}

/**
 * Hover belongs to one element, never to the scene. A hover change wakes the
 * element it leaves and the element it enters; nothing else re-renders, so a
 * pointer sweep across a large house costs two small renders per crossing
 * instead of a walk over every level, system and room.
 */
export interface SceneHover {
  current(): string | null;
  /** Wakes `listener` when hover enters or leaves `id`. */
  watch(id: string, listener: () => void): () => void;
  /** Wakes `listener` on every hover change. */
  watchAll(listener: () => void): () => void;
  set(id: string | null): void;
}

export function createSceneHover(initial: string | null = null): SceneHover {
  let hovered = initial;
  const byId = new Map<string, Set<() => void>>();
  const all = new Set<() => void>();
  const wake = (id: string | null) => {
    if (id === null) return;
    const listeners = byId.get(id);
    if (listeners) for (const listener of [...listeners]) listener();
  };
  return {
    current: () => hovered,
    watch(id, listener) {
      let listeners = byId.get(id);
      if (!listeners) {
        listeners = new Set();
        byId.set(id, listeners);
      }
      const own = listeners;
      own.add(listener);
      return () => {
        own.delete(listener);
        if (own.size === 0 && byId.get(id) === own) byId.delete(id);
      };
    },
    watchAll(listener) {
      all.add(listener);
      return () => all.delete(listener);
    },
    set(id) {
      if (id === hovered) return;
      const left = hovered;
      hovered = id;
      wake(left);
      wake(id);
      for (const listener of [...all]) listener();
    },
  };
}

const NO_HOVER = createSceneHover();
const SceneHoverCtx = createContext<SceneHover>(NO_HOVER);

export function SceneHoverProvider({ value, children }: { value: SceneHover; children: ReactNode }) {
  return <SceneHoverCtx.Provider value={value}>{children}</SceneHoverCtx.Provider>;
}

export function useSceneHovered(id: string): boolean {
  const hover = useContext(SceneHoverCtx);
  const subscribe = useCallback((listener: () => void) => hover.watch(id, listener), [hover, id]);
  return useSyncExternalStore(subscribe, () => hover.current() === id, () => false);
}

/** The hovered id when it is one of `ids`; re-renders only when that answer changes. */
export function useSceneHoveredAmong(ids: ReadonlySet<string>): string | null {
  const hover = useContext(SceneHoverCtx);
  const read = () => {
    const id = hover.current();
    return id !== null && ids.has(id) ? id : null;
  };
  return useSyncExternalStore(hover.watchAll, read, () => null);
}

export function Selectable({
  id,
  selected,
  onSelect,
  onHover,
  children,
  inert = false,
}: {
  id: string;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  children: ReactNode;
  /**
   * Highlight overlays sit coplanar above merged static shells. They must not
   * intercept pointer events (the instanced pick proxies own picking), so
   * inert renders a plain group with the same identity.
   */
  inert?: boolean;
}) {
  const actions = useContext(SelectableActionsCtx);
  if (inert) {
    return <group userData={{ id, selected }}>{children}</group>;
  }
  return (
    <group
      onClick={(e) => {
        e.stopPropagation();
        // Right-click opens the element menu via onContextMenu; it must not
        // also select (inspect) the element. Only left-click selects.
        const button =
          (e as unknown as { button?: number }).button ??
          (e.nativeEvent as unknown as { button?: number }).button ??
          0;
        if (button !== 0) return;
        onSelect(id);
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 2) return;
        actions.beginElementMenu(id, e.clientX, e.clientY);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        scheduleHoverCommit(onHover, id);
      }}
      onPointerOut={() => scheduleHoverCommit(onHover, null)}
      userData={{ id, selected }}
    >
      {children}
    </group>
  );
}
