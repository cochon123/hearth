"use client";

import { useEffect, useMemo, useState } from "react";
import { lazyComponent } from "@/lib/lazy-component";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { createEmptyHouse } from "@/core/samples/empty";
import { EditorSessionContext } from "@/editor/session-context";
import { platform } from "@/platform";
import { applyPreparedProject, preparedProject } from "@/editor/experience/project";
import { duplicateStoredHouse, listHouses, openFailure, openStoredHouse, rememberHouse, rememberedHouseId } from "@/editor/houses";
import { legacyNotice, moveLegacyBrowserHouses } from "@/editor/browser-legacy";
import { getHouseLink } from "@/editor/house-link";
import { moveNotice } from "@/editor/house-import";
import { loadEditorPrefs } from "@/editor/editor-prefs";
import { flashNativeSaveError } from "@/editor/experience/save-error";
import { useExperienceStore } from "@/editor/experience/store";
import { OnboardingFlow } from "@/editor/onboarding/OnboardingFlow";
import { loadLiveParts } from "@/editor/live-session";
import { RecoveryActions, StudioErrorBoundary, StudioMessage } from "@/editor/StudioErrorBoundary";
import { BROWSER_UPDATE_BLOCKED, HOUSE_MOVED } from "@/service/house-handoff";
import { houseSync, useEditorStore } from "@/editor/store";
import { DesktopDragStrip } from "@/editor/shell/WindowControls";
import { currentLayout } from "@/shell/layouts";
import { useBrand, useLayout } from "@/shell/LayoutProvider";
import { shell } from "@hearth/words";
import { useWords } from "@/words/use-words";
import { getSharedAgentClient } from "@/agent/client/agent-client";
import { isVillaPerfQuery, isCanvasPerfQuery, isWorkloadPerfQuery } from "@/editor/perf/perf-query";

const VillaBenchRunner = lazyComponent(() => import("@/editor/perf/VillaBenchRunner").then((mod) => ({ default: mod.VillaBenchRunner })));
const CanvasBenchRunner = lazyComponent(() => import("@/editor/perf/CanvasBenchRunner").then((mod) => ({ default: mod.CanvasBenchRunner })));
const WorkloadBenchRunner = lazyComponent(() => import("@/editor/perf/WorkloadBenchRunner").then((mod) => ({ default: mod.WorkloadBenchRunner })));

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function villaPerfLabel(): string {
  if (typeof window === "undefined") return "run";
  try {
    return new URLSearchParams(window.location.search).get("label")?.trim() || "run";
  } catch {
    return "run";
  }
}

function StudioApp() {
  const { Frame, tools } = useLayout();
  const { Mark } = useBrand();
  const w = useWords();
  const hydrated = useEditorStore((s) => s.hydrated);
  const readOnlyHouse = useEditorStore((s) => Boolean(s.readOnlyHouses[s.model.id]));
  const persistStatus = useEditorStore((s) => s.persistStatus);
  const persistMessage = useEditorStore((s) => s.persistMessage);
  const hydrate = useEditorStore((s) => s.hydrate);
  const dispatch = useEditorStore((s) => s.dispatch);
  const setPriceOverride = useEditorStore((s) => s.setPriceOverride);
  const setContingencyPct = useEditorStore((s) => s.setContingencyPct);
  const dispatchBatch = useEditorStore((s) => s.dispatchBatch);
  const expandIssues = useEditorStore((s) => s.expandIssues);

  const prefsHydrated = useExperienceStore((s) => s.prefsHydrated);
  const onboardingComplete = useExperienceStore((s) => s.onboardingComplete);
  const hydrateExperience = useExperienceStore((s) => s.hydrateExperience);
  const setHasSavedWork = useExperienceStore((s) => s.setHasSavedWork);
  const setProject = useExperienceStore((s) => s.setProject);
  const setChatRevealed = useExperienceStore((s) => s.setChatRevealed);
  const completeOnboarding = useExperienceStore((s) => s.completeOnboarding);

  const [loadTimedOut, setLoadTimedOut] = useState(false);
  const [updateBlocked, setUpdateBlocked] = useState(false);

  // A handle for the real-app checks: development builds only (the bundle of a production build never holds it).
  useEffect(() => {
    if (process.env.NODE_ENV === "development") void import("./dev-handle").then((m) => m.installStudioHandle());
  }, []);

  useEffect(() => {
    let cancelled = false;
    const fail = (err: unknown) => {
      const message = shell.t("studio.openFailed", { reason: errorMessage(err) });
      // (the person's own settings are read here too, or the window would wait on them and never say what went wrong)
      hydrateExperience({ hasSavedWork: true, persistence: platform().houses.persistence });
      try {
        hydrate({ model: createEmptyHouse(), status: "corrupt", message });
      } catch {
        hydrate({ model: createEmptyHouse(), status: "corrupt", message });
      }
    };

    void (async () => {
      try {
        const { houses } = platform();
        // (a page about one house that cannot open it says so; any other window carries on with the houses it keeps)
        const desktopProject = houses.single ? await houses.current() : await houses.current().catch(() => null);
        if (houses.single && !desktopProject) throw new Error(shell.t("studio.pageFailed"));
        if (cancelled) return;

        // The studio on the history (stage 4): the model code is requested once, before a house is opened on it; with the mode off this does nothing.
        await loadLiveParts().catch(() => undefined);
        if (cancelled) return;

        if (isVillaPerfQuery() || isCanvasPerfQuery() || isWorkloadPerfQuery()) {
          hydrate({ model: createEmptyHouse(), status: "ok" });
          hydrateExperience({ hasSavedWork: true, persistence: "browser" });
          completeOnboarding();
          setChatRevealed(true);
          return;
        }

        // Which house this window opens: the one the desktop app says is open, else the one this window had open (kept for a reload), else the library's most recent. Every house, in the desktop app
        // and in a browser, comes from the house service.
        // Houses a browser kept before there was a service (its single slot, its old library) come in once, and so do those it kept in its own helper before it was paired with Hearth on the computer;
        // any that cannot be brought in are named to the person, and stay where they are.
        const notices: string[] = [];
        const legacy = legacyNotice(await moveLegacyBrowserHouses(getHouseLink()).catch(() => null));
        if (legacy) notices.push(legacy);
        const moved = moveNotice(await houses.handOver().catch(() => null));
        if (moved) notices.push(moved);
        const announce = () => {
          if (notices.length > 0) useEditorStore.setState({ persistStatus: "save-error", persistMessage: notices.join(" ") });
        };
        // (a service that cannot be asked is not an empty library: the person is told, and nothing is made in its place)
        let library: Awaited<ReturnType<typeof listHouses>>;
        for (;;) {
          try {
            library = await listHouses();
            if (cancelled) return;
            setUpdateBlocked(false);
            break;
          } catch (err) {
            if (cancelled) return;
            if (errorMessage(err) === BROWSER_UPDATE_BLOCKED) {
              setUpdateBlocked(true);
              setLoadTimedOut(false);
              await new Promise((resolve) => setTimeout(resolve, 750));
              if (cancelled) return;
              continue;
            }
            hydrateExperience({ hasSavedWork: true, persistence: houses.persistence });
            hydrate({ model: createEmptyHouse(), status: "corrupt", message: errorMessage(err) });
            return;
          }
        }
        const known = new Set(library.map((row) => row.id));
        const nameOf = new Map(library.map((row) => [row.id, row.name]));
        const wanted = [desktopProject?.id ?? desktopProject?.model?.id, rememberedHouseId()].filter((id): id is string => Boolean(id));
        const order = houses.single ? wanted.slice(0, 1) : [...wanted.filter((id) => known.has(id)), ...library.map((row) => row.id)];
        const unopened: string[] = [];
        for (const id of new Set(order)) {
          let live: Awaited<ReturnType<typeof openStoredHouse>> = null;
          try {
            live = await openStoredHouse(id);
          } catch (err) {
            // a house that cannot be opened is said so, by name; the next one is tried, and none is ever replaced by an empty house
            unopened.push(openFailure(nameOf.get(id) ?? id, err));
            continue;
          }
          if (cancelled) return;
          if (!live) continue;
          const project = await preparedProject(live, "opened");
          if (cancelled) return;
          rememberHouse(live.model.id);
          hydrate({ model: live.model, live, status: "ok", editor: loadEditorPrefs(live.model.id) });
          hydrateExperience({ hasSavedWork: true, persistence: project.persistence });
          setProject({ name: project.name, path: project.path, kind: "opened", houseId: live.model.id }, project.persistence);
          setHasSavedWork(true);
          setChatRevealed(desktopProject ? true : currentLayout().profile.revealChatOnStart({ hasSavedWork: true }));
          notices.push(...unopened);
          announce();
          return;
        }
        if (unopened.length > 0) {
          // houses are kept here and none could be opened: the person is told which, and what to do, instead of being handed an empty house that looks like theirs gone
          hydrateExperience({ hasSavedWork: true, persistence: houses.persistence });
          hydrate({ model: createEmptyHouse(), status: "corrupt", message: shell.t("studio.noneOpened", { houses: unopened.join(" ") }) });
          return;
        }

        // Nothing is kept yet: an empty house, which is not kept until the person changes it.
        hydrateExperience({ hasSavedWork: false, persistence: houses.persistence });
        hydrate({ model: createEmptyHouse(), status: "ok" });
        announce();
      } catch (err) {
        fail(err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [completeOnboarding, hydrate, hydrateExperience, setChatRevealed, setHasSavedWork, setProject]);

  // Only the current house belongs on the opening path. Migration and pruning
  // maintain the switcher after the first screen has had a chance to paint.
  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const { appLibrary } = platform().houses;
        const ids = (await listHouses()).map((row) => row.id);
        if (cancelled) return;
        const known = new Set(ids);
        const { recents, replaceRecents } = useExperienceStore.getState();
        const pruned = recents.filter((row) => !row.houseId || known.has(row.houseId) || (appLibrary && row.path));
        if (pruned.length !== recents.length) replaceRecents(pruned);
      })().catch(() => { /* Keep recents if storage is temporarily unavailable. */ });
    }, 100);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [hydrated]);

  useEffect(() => {
    if (hydrated) return;
    const t = window.setTimeout(() => setLoadTimedOut(true), 12_000);
    return () => window.clearTimeout(t);
  }, [hydrated]);

  // Send the window's latest edits before the desktop app closes.
  useEffect(() => {
    return platform().window.onBeforeClose(async (mode) => {
      const agentClient = getSharedAgentClient();
      if (mode === "final") {
        await agentClient.flush();
      }
      try {
        await houseSync.flushAll();
        useExperienceStore.getState().setNativeSaveError(null);
      } catch (err) {
        flashNativeSaveError(err instanceof Error ? err.message : shell.t("studio.notSaved"));
        throw err;
      }
    });
  }, []);

  const session = useMemo(
    () => ({
      dispatch,
      dispatchBatch,
      expandIssues,
      setPriceOverride,
      setContingencyPct,
      tools,
    }),
    [dispatch, dispatchBatch, expandIssues, setPriceOverride, setContingencyPct, tools],
  );

  if (!hydrated || !prefsHydrated) {
    if (updateBlocked) return <StudioMessage title={BROWSER_UPDATE_BLOCKED} body={w.t("shell:studio.otherTabs")} actions={null} />;
    if (loadTimedOut) {
      return (
        <StudioMessage
          title={w.t("shell:studio.slow")}
          body={w.t("shell:studio.slowDetail")}
          actions={
            <>
              <Button
                onClick={() => {
                  hydrate({ model: createEmptyHouse(), status: "ok" });
                  hydrateExperience({ hasSavedWork: false });
                  completeOnboarding();
                }}
              >
                {w.t("shell:studio.openEmpty")}
              </Button>
              <RecoveryActions showExport={false} />
            </>
          }
        />
      );
    }
    return (
      <div className="flex h-dvh items-center justify-center bg-background text-muted-foreground">
        <DesktopDragStrip />
        <div className="grid justify-items-center gap-4" role="status" aria-live="polite">
          <Mark size={48} className="animate-pulse motion-reduce:animate-none" />
          <p className="text-sm">{w.t("shell:studio.opening")}</p>
        </div>
      </div>
    );
  }

  if (persistStatus === "corrupt" && platform().houses.single) {
    // (a page about one house offers no empty house in its place: only trying again)
    return (
      <StudioMessage
        title={w.t("shell:studio.pageFailed")}
        body={persistMessage ?? w.t("shell:studio.pageFailed")}
        actions={<Button onClick={() => window.location.reload()}>{w.t("shell:studio.reload")}</Button>}
      />
    );
  }

  if (persistStatus === "corrupt") {
    return (
      <StudioMessage
        title={w.t("shell:studio.corrupt")}
        body={persistMessage ?? w.t("shell:studio.corruptDetail")}
        actions={
          <Button
            onClick={() => {
              hydrate({ model: createEmptyHouse(), status: "ok" });
            }}
          >
            {w.t("shell:studio.continueEmpty")}
          </Button>
        }
      />
    );
  }

  if (!isVillaPerfQuery() && !isCanvasPerfQuery() && !isWorkloadPerfQuery() && !onboardingComplete) {
    return (
      <EditorSessionContext.Provider value={session}>
        <OnboardingFlow />
      </EditorSessionContext.Provider>
    );
  }

  return (
    <TooltipProvider>
      {readOnlyHouse && (
        <div role="status" className="fixed bottom-4 left-4 z-50 flex max-w-lg items-center gap-3 rounded-md border bg-background p-3 text-sm shadow-md">
          <span>{HOUSE_MOVED}</span>
          <Button size="sm" onClick={() => {
            const { model } = useEditorStore.getState();
            void duplicateStoredHouse(model.id, w.t("shell:studio.copyName", { name: model.name }), true).then((live) => preparedProject(live, "opened")).then(applyPreparedProject).catch(() => {
              useEditorStore.setState({ persistStatus: "save-error", persistMessage: w.t("shell:studio.copyFailed") });
            });
          }}>{w.t("shell:studio.makeCopy")}</Button>
        </div>
      )}
      <EditorSessionContext.Provider value={session}>
        <Frame />
        {isVillaPerfQuery() ? <VillaBenchRunner label={villaPerfLabel()} /> : null}
        {isCanvasPerfQuery() ? <CanvasBenchRunner label={villaPerfLabel()} /> : null}
        {isWorkloadPerfQuery() ? <WorkloadBenchRunner label={villaPerfLabel()} /> : null}
      </EditorSessionContext.Provider>
    </TooltipProvider>
  );
}

export function Studio() {
  return (
    <StudioErrorBoundary>
      <StudioApp />
    </StudioErrorBoundary>
  );
}
