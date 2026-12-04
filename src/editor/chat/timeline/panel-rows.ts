"use client";

import { useLayoutEffect, useMemo } from "react";
import { useEditorStore } from "@/editor/store";
import { useExploreStore } from "@/explore/store";
import { useSelectionChatStore } from "@/explore/ui/selection-chat-store";
import type { TimelineRow } from "./types";

const NO_PANELS: readonly string[] = [];

/**
 * Keeps a panel under the reply that opened it only while it is still open in
 * the walkthrough, and tells the view which panels the chat now carries so the
 * same card is not drawn twice.
 */
export function useOpenPanelRows(rows: TimelineRow[]): TimelineRow[] {
  const exploring = useEditorStore((s) => s.viewMode === "explore");
  const panels = useExploreStore((s) => s.panels);
  const shown = useMemo(() => {
    if (!rows.some((row) => row.kind === "panel")) return rows;
    const open = new Set(exploring ? panels.map((panel) => panel.id) : []);
    return rows.filter((row) => row.kind !== "panel" || open.has(row.panelId));
  }, [exploring, panels, rows]);
  const ids = useMemo(() => shown.flatMap((row) => (row.kind === "panel" ? [row.panelId] : [])), [shown]);

  useLayoutEffect(() => {
    const current = useSelectionChatStore.getState().panelsInChat;
    if (current.length === ids.length && current.every((id, index) => id === ids[index])) return;
    useSelectionChatStore.setState({ panelsInChat: ids.length === 0 ? NO_PANELS : ids });
  }, [ids]);
  useLayoutEffect(() => () => useSelectionChatStore.setState({ panelsInChat: NO_PANELS }), []);

  return shown;
}
