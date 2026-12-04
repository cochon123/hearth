"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { useEditorStore } from "@/editor/store";
import { useActions, useTools } from "@/shell/LayoutProvider";
import type { Actions } from "@/shell/actions";
import type { ToolStore } from "@/shell/tool-state";
import { getSystem } from "@/systems/registry";
import {
  dispatchShellEvent,
  NEW_THREAD_EVENT,
  OPEN_EFFORT_PICKER_EVENT,
  OPEN_MODEL_PICKER_EVENT,
  STOP_TURN_EVENT,
  TOGGLE_CANVAS_FULLSCREEN_EVENT,
} from "./events";
import {
  hasOpenOverlay,
  isCanvasTarget,
  isComposerTarget,
  isTypingTarget,
  resolveShellCommand,
  SHELL_SHORTCUTS,
  type ShellCommand,
} from "./keybindings";
import { usePanelStore } from "./panel-store";
import { noteViewTouched } from "@/editor/view-hold";

interface ShellKeybindingHandlers {
  onOpenPalette: () => void;
  onClosePalette: () => void;
  onNewThread?: () => void;
}

/** Window-level dispatcher. Studio no longer registers its own keydown listener. */
export function useShellKeybindings(handlers: ShellKeybindingHandlers): void {
  const onOpenPalette = handlers.onOpenPalette;
  const onClosePalette = handlers.onClosePalette;
  const onNewThread = handlers.onNewThread;
  const actions = useActions();
  const actionsRef = useRef(actions);
  const tools = useTools();
  const toolsRef = useRef(tools);
  useLayoutEffect(() => {
    actionsRef.current = actions;
    toolsRef.current = tools;
  }, [actions, tools]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target;
      const typing = isTypingTarget(target);
      const composerFocused = isComposerTarget(target);
      const canvasFocused = isCanvasTarget(target);
      const turnRunning = Boolean(document.querySelector("[data-hearth-turn-running='true']"));

      const command = resolveShellCommand(e, {
        typing,
        composerFocused,
        canvasFocused,
        turnRunning,
        overlayOpen: e.key === "Escape" && hasOpenOverlay(),
      });

      // (a key whose action the layout does not offer is not taken: it is not in the layout's shortcut list either)
      const action = command ? SHELL_SHORTCUTS[command].action : undefined;
      const offered = !action || actionsRef.current.has(action);
      if (command && offered) {
        e.preventDefault();
        e.stopPropagation();
        runCommand(command, {
          onOpenPalette,
          onClosePalette,
          onNewThread,
        }, actionsRef.current, toolsRef.current);
        return;
      }

      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      // Letters move the visitor in the walkthrough (W/A/S/D, E/Q); drawing tools don't apply there.
      if (useEditorStore.getState().viewMode === "explore") return;
      // Where the layout has no drawing tools, their letters stay inert too.
      if (!actionsRef.current.has("tool.keys")) return;

      const sys = getSystem(useEditorStore.getState().activeSystemId);
      const toolKey = e.key.toUpperCase();
      const tool = sys?.tools.find((t) => t.shortcut === toolKey);
      if (tool && !e.shiftKey) {
        e.preventDefault();
        toolsRef.current.getState().setTool(tool.id);
        return;
      }
      sys?.tools
        .find((t) => t.id === toolsRef.current.getState().activeToolId)
        ?.onKeyDown?.(e, useEditorStore.getState().getApi(toolsRef.current));
    };

    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClosePalette, onNewThread, onOpenPalette]);
}

function runCommand(command: ShellCommand, handlers: ShellKeybindingHandlers, actions: Actions, tools: ToolStore): void {
  const panel = usePanelStore.getState();
  const editor = useEditorStore.getState();

  switch (command) {
    case "sidebar.toggle":
      panel.toggleSidebar();
      return;
    case "canvas.toggle":
      panel.toggleCanvas();
      return;
    case "canvas.expand":
      dispatchShellEvent(TOGGLE_CANVAS_FULLSCREEN_EVENT);
      return;
    case "thread.new":
      handlers.onNewThread?.();
      dispatchShellEvent(NEW_THREAD_EVENT);
      return;
    case "model.toggle":
      dispatchShellEvent(OPEN_MODEL_PICKER_EVENT);
      return;
    case "effort.toggle":
      dispatchShellEvent(OPEN_EFFORT_PICKER_EVENT);
      return;
    case "palette.toggle":
      handlers.onOpenPalette();
      return;
    case "turn.stop":
      dispatchShellEvent(STOP_TURN_EVENT);
      return;
    case "view.plan":
      noteViewTouched();
      editor.setViewMode("plan");
      return;
    case "view.three":
      noteViewTouched();
      editor.setViewMode("three");
      return;
    case "view.split":
      if (!actions.has("view.split")) return;
      noteViewTouched();
      editor.setViewMode("split");
      return;
    case "view.explore":
      noteViewTouched();
      editor.setViewMode("explore");
      return;
    case "view.fit":
      noteViewTouched();
      editor.requestFit();
      return;
    case "history.undo":
      editor.undo();
      return;
    case "history.redo":
      editor.redo();
      return;
    case "selection.delete": {
      const selected = editor.selection;
      if (selected.length === 0 || !actions.has("edit.delete")) return;
      editor.dispatch({ type: "elements.batch", payload: { remove: selected } });
      editor.select([]);
      return;
    }
    case "escape.clear":
      handlers.onClosePalette();
      // The walkthrough owns Esc (drop the clicked surface, then leave);
      // collapsing the canvas here would undo the full view mid-visit.
      if (editor.viewMode === "explore") return;
      {
        const slice = panel.byProjectId[panel.activeProjectId];
        if (slice?.canvasExpanded) {
          panel.setCanvasExpanded(false);
          return;
        }
      }
      if (tools.getState().draft) tools.getState().setDraft(null);
      else tools.getState().setTool("select");
      return;
  }
}
