"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { UserInputPart } from "@/agent/contracts";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AgentSessionProvider, useAgentChrome } from "@/editor/chat/AgentSession";
import { IntentBar } from "@/editor/panels/IntentBar";
import { TopBar } from "@/editor/panels/TopBar";
import { platform } from "@/platform";
import { applyPreparedProject, deleteHouse, duplicateHouse, prepareNewProject, renameHouse, switchToThreadProject } from "@/editor/experience/project";
import { experienceProjectId } from "@/editor/experience/recents";
import { useExperienceStore } from "@/editor/experience/store";
import { useActions, useProfile } from "@/shell/LayoutProvider";
import { useWords } from "@/words/use-words";
import { houseSync, useEditorStore } from "@/editor/store";
import { listHouses } from "@/editor/houses";
import { startPanelPersistence } from "@/explore/panel-persist";
import { usePrefersReducedMotion } from "@/editor/experience/motion";
import { CanvasPanel } from "./CanvasPanel";
import { EditContextMenu } from "./EditContextMenu";
import { ChatColumn } from "./ChatColumn";
import { NewStartDialog, type NewHouseStart } from "./NewStartDialog";
import { useShellKeybindings } from "./use-shell-keybindings";
import {
  CHAT_MIN_PX,
  CANVAS_MIN_PX,
  CANVAS_SHEET_BREAKPOINT_PX,
  clampCanvasWidthPct,
  DEFAULT_PANEL_STATE,
  openCanvasOnFirstTurn,
  resolveProjectId,
  SIDEBAR_MAX_WIDTH_PX,
  SIDEBAR_MIN_WIDTH_PX,
  SIDEBAR_WIDTH_PX,
  usePanelStore,
} from "./panel-store";
import { beginShellResize, endShellResize, isShellResizing } from "./resize-session";
import { ResizeHandle } from "./ResizeHandle";
import { ThreadSidebar } from "./ThreadSidebar";
import { runDraftHeroTransition } from "./transitions";
import type { ShellLayoutState } from "./types";

export const AppShell = memo(function AppShell() {
  useEffect(() => startPanelPersistence(), []);
  return (
    <AgentSessionProvider>
      <AppShellInner />
    </AgentSessionProvider>
  );
});

const AppShellInner = memo(function AppShellInner() {
  const {
    send,
    newThread,
    selectThread,
    threads,
    threadId,
    renameThread,
    deleteThread,
    running,
  } = useAgentChrome();
  const houseId = useEditorStore((s) => s.model.id);
  const profile = useProfile();
  const library = useActions().has("view.library");
  const w = useWords();
  const project = useExperienceStore((s) => s.project);
  const recents = useExperienceStore((s) => s.recents);
  const projectId = resolveProjectId({
    projectPath: project?.path,
    projectName: project?.name,
    houseId,
  });
  const houses = recents.map((row) => ({
    id: experienceProjectId(row),
    name: row.name,
  }));
  const activeProjectId = project ? experienceProjectId(project) : projectId;

  const setActiveProjectId = usePanelStore((s) => s.setActiveProjectId);
  const panel = usePanelStore((s) => s.byProjectId[projectId] ?? DEFAULT_PANEL_STATE);
  // (a layout without the library never opens it, whatever the panel kept)
  const sidebarOpen = library && panel.sidebarOpen;
  const toggleCanvas = usePanelStore((s) => s.toggleCanvas);
  const setCanvasWidthPct = usePanelStore((s) => s.setCanvasWidthPct);
  const setSidebarWidthPx = usePanelStore((s) => s.setSidebarWidthPx);
  const setCanvasExpanded = usePanelStore((s) => s.setCanvasExpanded);

  const [intentOpen, setIntentOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const canvasFreezeRef = useRef<HTMLDivElement>(null);
  const widthPctRef = useRef(panel.canvasWidthPct);
  const sidebarWidthRef = useRef(panel.sidebarWidthPx ?? SIDEBAR_WIDTH_PX);
  const sidebarOpenRef = useRef(sidebarOpen);
  const projectIdRef = useRef(projectId);
  const reducedMotion = usePrefersReducedMotion();

  useLayoutEffect(() => {
    widthPctRef.current = panel.canvasWidthPct;
    sidebarWidthRef.current = panel.sidebarWidthPx ?? SIDEBAR_WIDTH_PX;
    sidebarOpenRef.current = sidebarOpen;
    projectIdRef.current = projectId;
  }, [panel.canvasWidthPct, sidebarOpen, panel.sidebarWidthPx, projectId]);

  useEffect(() => {
    setActiveProjectId(projectId);
  }, [projectId, setActiveProjectId]);

  // A house the layout shows at once (a sample, a company's plan) opens with its plan; a blank start still waits for the first message. A later close stays closed.
  const showHouseOnStart = profile.showHouseOnStart({ projectKind: project?.kind });
  useEffect(() => {
    if (!showHouseOnStart) return;
    const open = () => openCanvasOnFirstTurn(projectId);
    if (usePanelStore.persist.hasHydrated()) {
      open();
      return;
    }
    return usePanelStore.persist.onFinishHydration(open);
  }, [showHouseOnStart, projectId]);

  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${CANVAS_SHEET_BREAKPOINT_PX - 1}px)`);
    const apply = () => setNarrow(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (narrow && panel.canvasExpanded) setCanvasExpanded(false, projectId);
  }, [narrow, panel.canvasExpanded, projectId, setCanvasExpanded]);

  const offersSplit = profile.views.includes("split");
  useEffect(() => {
    if (offersSplit) return;
    // A layout without split view leaves it for 3D, whoever asks for split (the AI too).
    const leaveSplit = (view: string) => {
      if (view === "split") useEditorStore.getState().setViewMode("three");
    };
    leaveSplit(useEditorStore.getState().viewMode);
    return useEditorStore.subscribe((state, previous) => {
      if (state.viewMode !== previous.viewMode) leaveSplit(state.viewMode);
    });
  }, [offersSplit]);

  // A drawer or sheet that opens from a button of ours has no Radix trigger, so
  // remember the last thing focused outside any dialog and hand focus back to it
  // when the layer closes. Otherwise focus drops to the page and a keyboard user starts over.
  const lastOutsideFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      // The page itself takes focus when a focused control unmounts; that is not somewhere to return to.
      if (target === document.body || target === document.documentElement) return;
      if (target instanceof HTMLElement && !target.closest('[role="dialog"]')) lastOutsideFocus.current = target;
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);
  const returnFocus = useCallback((event: Event) => {
    const opener = lastOutsideFocus.current;
    if (!opener?.isConnected || opener === document.body || opener === document.documentElement) return;
    event.preventDefault();
    opener.focus();
  }, []);

  const openNewHouse = useCallback(() => setNewOpen(true), []);

  useEffect(() => {
    const { appLibrary } = platform().houses;
    // Every house comes from the house service, in the desktop app and in a browser.
    void listHouses().then((rows) => {
      if (rows.length === 0 && !appLibrary) return;
      useExperienceStore.getState().replaceRecents(
        rows.map((row) => ({
          name: row.name,
          path: null,
          kind: "opened" as const,
          houseId: row.id,
        })),
      );
    }).catch(() => undefined);
  }, [panel.sidebarOpen]);

  const handleSend = useCallback(
    (parts: UserInputPart[]) => {
      const hasContent = parts.some(
        (part) =>
          (part.type === "text" && part.text.trim()) ||
          part.type === "image" ||
          part.type === "file" ||
          part.type === "mention",
      );
      if (!hasContent) return;
      void runDraftHeroTransition(() => {
        openCanvasOnFirstTurn(projectId);
      });
      return send(parts);
    },
    [projectId, send],
  );

  const gridTransition = reducedMotion
    ? "none"
    : "grid-template-columns var(--panel-animation-duration) ease";

  const onResizeStart = useCallback(() => {
    beginShellResize();
    const grid = gridRef.current;
    if (grid) grid.style.transition = "none";
  }, []);

  const onResize = useCallback((clientX: number) => {
    const row = rowRef.current;
    const grid = gridRef.current;
    if (!row || !grid) return;
    const rect = row.getBoundingClientRect();
    const sidebar = sidebarOpenRef.current ? sidebarWidthRef.current + 6 : 0;
    const usable = Math.max(1, rect.width - sidebar);
    const canvasPx = rect.right - clientX;
    const pct = clampCanvasWidthPct((canvasPx / usable) * 100, usable);
    widthPctRef.current = pct;
    grid.style.setProperty("--canvas-fr", `${pct}fr`);
    grid.style.setProperty("--chat-fr", `${100 - pct}fr`);
  }, []);

  const onResizeEnd = useCallback(() => {
    const grid = gridRef.current;
    if (grid) grid.style.transition = gridTransition;
    endShellResize();
    setCanvasWidthPct(widthPctRef.current, projectIdRef.current);
  }, [gridTransition, setCanvasWidthPct]);

  const onSidebarResize = useCallback((clientX: number) => {
    const row = rowRef.current;
    const grid = gridRef.current;
    if (!row || !grid) return;
    const rect = row.getBoundingClientRect();
    const canvasDocked = panel.canvasOpen && !narrow && !panel.canvasExpanded;
    const minimumMain = canvasDocked ? CHAT_MIN_PX + CANVAS_MIN_PX + 12 : CHAT_MIN_PX + 6;
    const maxWidth = Math.max(0, Math.min(SIDEBAR_MAX_WIDTH_PX, rect.width - minimumMain));
    const width = Math.min(
      maxWidth,
      Math.max(Math.min(SIDEBAR_MIN_WIDTH_PX, maxWidth), clientX - rect.left),
    );
    sidebarWidthRef.current = width;
    grid.style.setProperty("--hearth-sidebar-width", `${width}px`);
  }, [narrow, panel.canvasExpanded, panel.canvasOpen]);

  const onSidebarResizeEnd = useCallback(() => {
    const grid = gridRef.current;
    if (grid) grid.style.transition = gridTransition;
    endShellResize();
    setSidebarWidthPx(sidebarWidthRef.current, projectIdRef.current);
  }, [gridTransition, setSidebarWidthPx]);

  const onCreateProject = useCallback(
    async (name: string, start: NewHouseStart = "scratch") => {
      const experience = useExperienceStore.getState();
      const fromId = projectIdRef.current;
      const fromPanel = usePanelStore.getState().byProjectId[fromId];
      const result = await prepareNewProject({
        name,
        kind: start,
        hasSavedWork: experience.hasSavedWork,
        confirmedReplace: true,
      });
      if (!result.ok) {
        throw new Error(result.message);
      }
      applyPreparedProject(result.project);
      experience.setHasSavedWork(true);
      experience.setChatRevealed(profile.revealChatOnStart({ hasSavedWork: true, projectKind: result.project.kind }));
      const toId = resolveProjectId({
        projectPath: result.project.path,
        projectName: result.project.name,
        houseId: result.project.model.id,
      });
      if (fromPanel?.sidebarOpen) usePanelStore.getState().setSidebarOpen(true, toId);
      newThread();
    },
    [newThread, profile],
  );

  const switchHouse = useCallback(async (houseId: string, houseName: string) => {
    if (houseId === activeProjectId) return true;
    const fromId = projectIdRef.current;
    const fromPanel = usePanelStore.getState().byProjectId[fromId];
    const result = await switchToThreadProject({
      threadProjectId: houseId,
      threadProjectName: houseName,
    });
    if (!result.ok) {
      useExperienceStore.getState().setNativeSaveError(result.message);
      return false;
    }
    useExperienceStore.getState().setNativeSaveError(null);
    applyPreparedProject(result.project);
    const toId = resolveProjectId({
      projectPath: result.project.path,
      projectName: result.project.name,
      houseId: result.project.model.id,
    });
    if (fromPanel?.sidebarOpen) usePanelStore.getState().setSidebarOpen(true, toId);
    if (fromPanel?.canvasOpen) usePanelStore.getState().setCanvasOpen(true, toId);
    return true;
  }, [activeProjectId]);

  const onSelectThread = useCallback(
    async (id: string, projectId: string) => {
      const thread = threads.find(
        (row) => row.id === id && row.projectId === projectId,
      );
      if (thread && thread.projectId !== activeProjectId) {
        const ok = await switchHouse(thread.projectId, thread.projectName);
        if (!ok) return false;
      }
      selectThread(id, projectId);
      return true;
    },
    [activeProjectId, selectThread, switchHouse, threads],
  );

  /** Opens the house when it is not the open one, then starts a new conversation in it. */
  const onNewThreadIn = useCallback(
    async (id: string) => {
      if (id !== activeProjectId) {
        const named = recents.find((row) => experienceProjectId(row) === id);
        if (!named) return;
        const ok = await switchHouse(id, named.name);
        if (!ok) return;
      }
      newThread();
    },
    [activeProjectId, newThread, recents, switchHouse],
  );

  /** A copy of the house, opened, with a new conversation: the original is left as it was. */
  const onDuplicateHouse = useCallback(
    async (id: string) => {
      const experience = useExperienceStore.getState();
      try {
        await houseSync.flushAll();
      } catch (err) {
        experience.setNativeSaveError(err instanceof Error ? err.message : w.t("shell:fileMenu.notice.notSaved"));
        return;
      }
      const result = await duplicateHouse(id);
      if (!result.ok) {
        experience.setNativeSaveError(result.message);
        return;
      }
      experience.setNativeSaveError(null);
      applyPreparedProject(result.project);
      experience.setHasSavedWork(true);
      experience.setChatRevealed(true);
      newThread();
    },
    [newThread, w],
  );

  const onRenameHouse = useCallback(async (id: string, name: string) => {
    await renameHouse(id, name);
  }, []);

  const onDeleteHouse = useCallback(
    async (id: string) => {
      const others = recents.filter((row) => experienceProjectId(row) !== id);
      if (id === activeProjectId) {
        // Move off the open house first so nothing writes it back.
        const next = others[0];
        if (next) {
          const ok = await switchHouse(experienceProjectId(next), next.name);
          if (!ok) throw new Error(w.t("shell:frame.switchFailed"));
          newThread();
        } else {
          await onCreateProject(w.t("shell:house.untitledName"), "scratch");
        }
      }
      await deleteHouse(id);
      for (const thread of threads) {
        if (thread.projectId === id) deleteThread(thread.id, id);
      }
    },
    [activeProjectId, deleteThread, newThread, onCreateProject, recents, switchHouse, threads, w],
  );

  const onNewThread = useCallback(() => {
    newThread();
  }, [newThread]);

  useShellKeybindings({
    onOpenPalette: () => setIntentOpen(true),
    onClosePalette: () => setIntentOpen(false),
    onNewThread: () => void onNewThread(),
  });

  const draft = !panel.canvasOpenedOnce && !panel.canvasOpen;
  const expanded = panel.canvasExpanded && panel.canvasOpen && !narrow;
  const dockedCanvas = panel.canvasOpen && !narrow && !expanded;
  const sheetCanvas = panel.canvasOpen && narrow;
  // On a phone or a narrow window the conversations come over the house as a drawer;
  // squeezed into a column they would leave the chat a sliver.
  const sidebarVisible = sidebarOpen && !expanded && !narrow;
  const drawerOpen = narrow && sidebarOpen && !expanded;
  const closeDrawer = () => {
    if (narrow) usePanelStore.getState().setSidebarOpen(false, projectIdRef.current);
  };

  const layoutState: ShellLayoutState = expanded ? "expanded" : draft ? "draft" : "docked";

  // Live splitter width lives on the grid CSS vars. If React paints mid-drag, keep that width.
  const canvasPct = isShellResizing() ? widthPctRef.current : panel.canvasWidthPct;
  const sidebarWidthPx = isShellResizing() ? sidebarWidthRef.current : panel.sidebarWidthPx ?? SIDEBAR_WIDTH_PX;
  const minimumMainWidth = dockedCanvas ? CHAT_MIN_PX + CANVAS_MIN_PX + 12 : CHAT_MIN_PX + 6;
  const gridColumns = useMemo(() => {
    const sidebar = sidebarVisible
      ? `minmax(0px, min(var(--hearth-sidebar-width), max(0px, calc(100% - ${minimumMainWidth}px))))`
      : "0px";
    const sidebarHandle = sidebarVisible ? "6px" : "0px";
    if (expanded) return `${sidebar} ${sidebarHandle} 0px 0px minmax(0, 1fr)`;
    if (dockedCanvas) {
      return `${sidebar} ${sidebarHandle} minmax(${CHAT_MIN_PX}px, var(--chat-fr)) 6px minmax(${CANVAS_MIN_PX}px, var(--canvas-fr))`;
    }
    return `${sidebar} ${sidebarHandle} minmax(0, 1fr) 0px 0px`;
  }, [dockedCanvas, expanded, minimumMainWidth, sidebarVisible]);
  const canvasMounted = panel.canvasOpen && !narrow;

  const sidebar = (
    <ThreadSidebar
      houses={houses}
      activeProjectId={activeProjectId}
      threads={threads}
      activeThreadId={threadId}
      onNewHouse={() => {
        closeDrawer();
        openNewHouse();
      }}
      onNewThreadIn={(id) => {
        closeDrawer();
        void onNewThreadIn(id);
      }}
      onRenameHouse={onRenameHouse}
      onDuplicateHouse={async (id) => {
        closeDrawer();
        await onDuplicateHouse(id);
      }}
      onDeleteHouse={onDeleteHouse}
      onNewThread={() => {
        closeDrawer();
        void onNewThread();
      }}
      onSelect={(id, projectId) => {
        closeDrawer();
        void onSelectThread(id, projectId);
      }}
      onRename={renameThread}
      onDelete={deleteThread}
    />
  );

  return (
    <div
      className="flex h-dvh min-w-0 flex-col overflow-hidden bg-background text-foreground"
      data-hearth-shell
      data-hearth-shell-state={layoutState}
    >
      <TopBar
        narrow={narrow}
        canvasOpen={panel.canvasOpen}
        canvasExpanded={expanded}
        draft={draft}
        onToggleCanvas={() => toggleCanvas(projectId)}
        onToggleSidebar={() => {
          if (expanded) setCanvasExpanded(false, projectId);
          else usePanelStore.getState().toggleSidebar(projectId);
        }}
      />
      <div ref={rowRef} className="relative min-h-0 min-w-0 flex-1">
        <div
          ref={gridRef}
          className="grid h-full min-h-0 min-w-0"
          style={{
            gridTemplateColumns: gridColumns,
            gridTemplateRows: "minmax(0, 1fr)",
            ["--canvas-fr" as string]: `${canvasPct}fr`,
            ["--chat-fr" as string]: `${100 - canvasPct}fr`,
            ["--hearth-sidebar-width" as string]: `${sidebarWidthPx}px`,
            transition: isShellResizing() || !dockedCanvas ? "none" : gridTransition,
          }}
        >
          <div
            className="min-h-0 min-w-0 overflow-hidden border-r border-sidebar-border"
            aria-hidden={sidebarVisible ? undefined : true}
            inert={!sidebarVisible ? true : undefined}
            style={{
              width: sidebarVisible ? "100%" : 0,
              opacity: sidebarVisible ? 1 : 0,
              transition: reducedMotion
                ? undefined
                : "width var(--panel-animation-duration) ease, opacity var(--panel-animation-duration) ease",
            }}
          >
            {narrow || !library ? null : sidebar}
          </div>

          {/* (a layout without the library has no sidebar to resize: the column stays, empty and unannounced) */}
          {library ? (
            <ResizeHandle
              kind="sidebar"
              onDrag={onSidebarResize}
              onDragStart={onResizeStart}
              onDragEnd={onSidebarResizeEnd}
              disabled={!sidebarVisible}
            />
          ) : (
            <div aria-hidden />
          )}

          <div
            className="min-h-0 min-w-0 overflow-hidden"
            aria-hidden={expanded ? true : undefined}
            inert={expanded ? true : undefined}
          >
            <ChatColumn draft={draft} onSend={handleSend} floatingComposer={expanded || sheetCanvas} />
          </div>
          <ResizeHandle
            onDrag={onResize}
            onDragStart={onResizeStart}
            onDragEnd={onResizeEnd}
            disabled={!dockedCanvas}
          />
          <div
            ref={canvasHostRef}
            className="relative min-h-0 min-w-0 overflow-hidden"
            aria-hidden={!canvasMounted ? true : undefined}
            inert={!canvasMounted ? true : undefined}
          >
            <div ref={canvasFreezeRef} className="h-full w-full">
              {canvasMounted ? <CanvasPanel narrow={narrow} turnInProgress={running} /> : null}
            </div>
          </div>
        </div>
      </div>

      {library ? (
        <Sheet open={drawerOpen} onOpenChange={(open) => usePanelStore.getState().setSidebarOpen(open, projectIdRef.current)}>
          <SheetContent side="left" className="gap-0 p-0" showCloseButton={false} data-hearth-sidebar-drawer onCloseAutoFocus={returnFocus}>
            <SheetHeader className="sr-only">
              <SheetTitle>{w.t("shell:frame.conversations")}</SheetTitle>
              <SheetDescription>{w.t("shell:frame.conversationsDetail")}</SheetDescription>
            </SheetHeader>
            {sidebar}
          </SheetContent>
        </Sheet>
      ) : null}

      <Sheet
        open={sheetCanvas}
        onOpenChange={(open) => {
          if (!open) usePanelStore.getState().setCanvasOpen(false, projectId);
          else usePanelStore.getState().setCanvasOpen(true, projectId);
        }}
      >
        {/* On a phone the bar over the house is one row: the way back, the views, undo and redo. The floors are a button over the house. */}
        <SheetContent
          side="right"
          className="h-dvh w-full max-w-none gap-0 p-0 sm:max-w-none data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-none"
          showCloseButton={false}
          onCloseAutoFocus={returnFocus}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{w.t("shell:frame.house")}</SheetTitle>
            <SheetDescription>{w.t("shell:frame.houseDetail")}</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1">
            <CanvasPanel narrow turnInProgress={running} onBack={() => usePanelStore.getState().setCanvasOpen(false, projectId)} />
          </div>
        </SheetContent>
      </Sheet>

      <NewStartDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        onNewProject={onCreateProject}
      />

      <IntentBar open={intentOpen} onOpenChange={setIntentOpen} />
      <EditContextMenu />
    </div>
  );
});
