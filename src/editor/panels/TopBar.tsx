"use client";

import { CircleArrowUp, PanelLeft } from "lucide-react";
import { memo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useEditorStore } from "@/editor/store";
import { usePlatform } from "@/platform";
import { useExperienceStore } from "@/editor/experience/store";
import { isQuietSaveError } from "@/editor/experience/save-error";
import { installAppUpdate, useAppUpdate } from "@/editor/experience/app-update";
import { SaveErrorDialog } from "@/editor/panels/SaveErrorDialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ViewModeSegment } from "@/editor/shell/ViewModeSegment";
import { useActions, useBrandName, useSlots } from "@/shell/LayoutProvider";
import { cn } from "@/lib/cn";
import { useWords } from "@/words/use-words";

export const TopBar = memo(function TopBar({
  onToggleCanvas,
  onToggleSidebar,
  narrow,
  canvasOpen,
  canvasExpanded,
  draft = false,
}: {
  onToggleCanvas: () => void;
  onToggleSidebar: () => void;
  narrow: boolean;
  canvasOpen: boolean;
  canvasExpanded: boolean;
  /** Nothing drawn yet: the plan has never opened, so there is no view to switch. */
  draft?: boolean;
}) {
  const persistStatus = useEditorStore((s) => s.persistStatus);
  const modelName = useEditorStore((s) => s.model.name);
  const projectName = useExperienceStore((s) => s.project?.name);
  const nativeSaveError = useExperienceStore((s) => s.nativeSaveError);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const appUpdate = useAppUpdate();
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const library = useActions().has("view.library");
  const { brand, primary: Primary } = useSlots();
  const brandName = useBrandName();
  const w = useWords();

  const hasSaveError =
    Boolean(nativeSaveError && !isQuietSaveError(nativeSaveError)) || persistStatus === "save-error";

  // Inside the desktop shell this row is the window's drag strip (the
  // native titlebar is hidden). Like T3 Code it paints no bar of its own:
  // transparent over the shell background, no bottom border, so the sidebar,
  // chat, and canvas read as one surface. Buttons and inputs opt out via CSS.
  const { chrome } = usePlatform().window;

  // On a phone the bar is one row of buttons that say what they are: the conversations on the left (or the place's mark where there are none), the main action (Deliver, with the build sheet in its
  // menu) and the house on the right. No two of them share room.
  if (narrow) {
    return (
      <header
        className="relative flex min-h-touch shrink-0 flex-nowrap items-center gap-1 bg-background px-2 py-1"
        data-hearth-topbar
        data-hearth-canvas-open={canvasOpen ? "true" : "false"}
        data-hearth-canvas-expanded={canvasExpanded ? "true" : "false"}
      >
        {library ? (
          <Button variant="ghost" size="sm" onClick={onToggleSidebar} title={w.t("shell:topBar.conversations")} className="min-w-0 shrink px-2">
            <PanelLeft className="max-[379px]:hidden" />
            <span className="truncate">{w.t("shell:topBar.conversations")}</span>
          </Button>
        ) : (
          <brand.Mark size={26} alt={brandName} className="ml-1 shrink-0" />
        )}
        {hasSaveError ? (
          <Button type="button" variant="link" size="xs" onClick={() => setSaveDialogOpen(true)} data-hearth-save-error title={w.t("shell:save.whatToDo")} className="shrink-0 text-micro font-normal text-destructive">
            {w.t("shell:topBar.notSaved")}
          </Button>
        ) : null}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {Primary ? <Primary narrow /> : null}
          <Button variant="outline" size="sm" onClick={onToggleCanvas} className="px-2.5">
            {canvasOpen ? w.t("shell:topBar.hideHouse") : w.t("shell:topBar.seeHouse")}
          </Button>
        </div>
        <SaveErrorDialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen} />
      </header>
    );
  }

  return (
    <header
      className={cn(
        "relative flex min-h-10 shrink-0 flex-nowrap items-center gap-1.5 bg-background px-2 py-1 sm:gap-2 sm:px-3",
        chrome.dragRegion && "hearth-drag-region select-none",
        // macOS traffic lights need a wider left inset than the overlay pad.
        chrome.trafficLightInset && "pl-[76px]",
      )}
      data-hearth-topbar
      data-hearth-desktop-titlebar={chrome.dragRegion ? "true" : undefined}
      data-hearth-canvas-open={canvasOpen ? "true" : "false"}
      data-hearth-canvas-expanded={canvasExpanded ? "true" : "false"}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
        {/* (with the house filling the window, the same button brings the conversation back, where there is a library or not) */}
        {library || canvasExpanded ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => {
                  onToggleSidebar();
                  // (without a library this button goes once the house is back beside the conversation: the keys go on from the house's own expand button)
                  if (!library) requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-hearth-canvas-expand]")?.focus());
                }}
                label={canvasExpanded ? w.t("shell:topBar.restorePlan") : w.t("shell:topBar.toggleConversations")}
                words={canvasExpanded ? undefined : w.t("shell:topBar.conversations")}
                title={canvasExpanded ? w.t("shell:topBar.restorePlan") : w.t("shell:topBar.conversations")}
              >
                <PanelLeft />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>{w.t("shell:topBar.conversations")}</TooltipContent>
          </Tooltip>
        ) : null}
        <div className="flex min-w-0 items-center gap-2">
          <brand.Mark size={26} alt={brand.markSaysName ? brandName : undefined} className="shrink-0" />
          {brand.markSaysName ? null : (
            <div
              className="min-w-0 translate-y-[1.8px] cursor-default truncate font-hearth text-lg leading-none text-foreground max-sm:hidden"
              data-hearth-wordmark
            >
              {brandName}
            </div>
          )}
          <span className="max-w-40 min-w-12 truncate border-l border-border pl-2 text-sm text-muted-foreground sm:max-w-56 lg:max-w-md" data-hearth-house-name title={projectName || modelName}>
            {projectName || modelName}
          </span>
          {hasSaveError ? (
            <Button
              type="button"
              variant="link"
              size="xs"
              onClick={() => setSaveDialogOpen(true)}
              data-hearth-save-error
              title={w.t("shell:save.whatToDo")}
              className="shrink-0 text-micro font-normal text-destructive"
            >
              {w.t("shell:topBar.notSaved")}
            </Button>
          ) : null}
        </div>
        {canvasOpen || draft || narrow ? null : <ViewModeSegment />}
      </div>
      <div className="ml-auto flex shrink-0 items-center justify-end gap-1">
        {appUpdate.status === "ready" ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="default"
                size="sm"
                disabled={installingUpdate}
                data-hearth-update-ready
                onClick={() => {
                  setInstallingUpdate(true);
                  void installAppUpdate().finally(() => setInstallingUpdate(false));
                }}
              >
                <CircleArrowUp />
                {installingUpdate ? w.t("shell:topBar.updating") : w.t("shell:topBar.update")}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {w.t("shell:topBar.updateReady", { version: appUpdate.version ?? "" })}
            </TooltipContent>
          </Tooltip>
        ) : null}
        {Primary ? <Primary narrow={false} /> : null}
      </div>
      <SaveErrorDialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen} />
    </header>
  );
});
