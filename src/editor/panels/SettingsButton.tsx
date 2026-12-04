"use client";

import { Settings } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePlatform } from "@/platform";
import { SAVE_ERROR_NOTICE, copySaveDetails, desktopErrorMessage, isQuietSaveError } from "@/editor/experience/save-error";
import { applyPreparedProject, bringHousesIn } from "@/editor/experience/project";
import { useExperienceStore } from "@/editor/experience/store";
import { useWords } from "@/words/use-words";
import { houseSync } from "@/editor/store";
import { listHouses } from "@/editor/houses";
import { broughtInNotice } from "@/library/import";
import { StudioSettings } from "@/editor/settings/StudioSettings";

/**
 * Settings, at the foot of the conversations list, and the flow that brings houses in from its Houses section (the
 * app's own dialog on the desktop, the page's chooser in a browser). Sending a house out lives in the deliver menu;
 * each house's own actions live in its menu in the list.
 */
export function SettingsButton() {
  const setChatRevealed = useExperienceStore((s) => s.setChatRevealed);
  const setHasSavedWork = useExperienceStore((s) => s.setHasSavedWork);
  const replaceRecents = useExperienceStore((s) => s.replaceRecents);
  const { houses } = usePlatform();
  const w = useWords();
  const fileRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const flushCurrentHouse = async () => {
    try {
      await houseSync.flushAll();
      return true;
    } catch (err) {
      const raw = err instanceof Error ? err.message : w.t("shell:fileMenu.notice.notSaved");
      if (isQuietSaveError(raw)) {
        setNotice(w.t("shell:fileMenu.notice.unfinished"));
      } else {
        copySaveDetails(raw);
        setNotice(SAVE_ERROR_NOTICE);
      }
      return false;
    }
  };

  const afterOpen = (project: Parameters<typeof applyPreparedProject>[0]) => {
    applyPreparedProject(project);
    setHasSavedWork(true);
    setChatRevealed(true);
  };

  const rememberImported = (rows: Array<{ id: string; name: string }>) => {
    replaceRecents(
      rows.map((row) => ({
        name: row.name,
        path: null,
        kind: "imported" as const,
        houseId: row.id,
      })),
    );
  };

  const refreshDesktopLibrary = async () => {
    const rows = await listHouses().catch((error) => {
      setNotice(desktopErrorMessage(error, w.t("shell:fileMenu.notice.libraryFailed")));
      return null;
    });
    if (!rows) return;
    replaceRecents(
      rows.map((row) => ({
        name: row.name,
        path: null,
        kind: "opened" as const,
        houseId: row.id,
      })),
    );
  };

  /** Settings asks; this owns the import flow and its dialogs. */
  const bringInHouses = () => {
    setSettingsOpen(false);
    if (houses.nativePicker) void bringIn();
    else window.setTimeout(() => fileRef.current?.click(), 0);
  };

  /** A house file, a shared copy or a backup: through the app's own dialog, or the file the page's chooser picked. */
  const bringIn = async (file?: File) => {
    if (!(await flushCurrentHouse())) return;
    const result = await bringHousesIn(file);
    if (!result.ok) {
      if (result.reason === "cancelled") return;
      if (file) setImportError(result.message);
      else setNotice(result.message);
      return;
    }
    if (result.entries) rememberImported(result.entries);
    else await refreshDesktopLibrary();
    afterOpen(result.project);
    if (result.project.kind === "imported") setNotice(broughtInNotice(result.count));
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="w-full justify-start gap-2 px-2 font-normal text-muted-foreground hover:text-sidebar-foreground"
        data-hearth-settings
        onClick={() => setSettingsOpen(true)}
      >
        <Settings className="size-3.5" />
        {w.t("shell:fileMenu.settings")}
      </Button>
      <input
        id="hearth-import-json"
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void bringIn(file);
          e.target.value = "";
        }}
      />
      <Dialog open={importError !== null} onOpenChange={() => setImportError(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{w.t("shell:fileMenu.bringInFailed")}</DialogTitle>
            <DialogDescription>{importError}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setImportError(null)}>{w.t("shell:dialog.close")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={notice !== null} onOpenChange={() => setNotice(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{w.t("shell:fileMenu.notice.title")}</DialogTitle>
            <DialogDescription>{notice}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setNotice(null)}>{w.t("shell:dialog.close")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {settingsOpen ? (
        <StudioSettings
          open
          onOpenChange={setSettingsOpen}
          initialSection="general"
          onBringInHouses={bringInHouses}
        />
      ) : null}
    </>
  );
}
