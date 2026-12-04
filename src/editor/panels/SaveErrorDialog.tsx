"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useExperienceStore } from "@/editor/experience/store";
import { useEditorStore } from "@/editor/store";
import { sharedCopyText } from "@/editor/house-copy";
import { downloadText, slugName } from "@/export";

export function SaveErrorDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const persistMessage = useEditorStore((s) => s.persistMessage);
  const nativeSaveError = useExperienceStore((s) => s.nativeSaveError);
  const retrySave = useEditorStore((s) => s.retrySave);
  const [retrying, setRetrying] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  const details = nativeSaveError ?? persistMessage ?? "Saving didn't finish.";

  const tryAgain = async () => {
    if (retrying) return;
    setRetrying(true);
    setRetryFailed(false);
    try {
      const saved = await retrySave();
      if (saved) useExperienceStore.getState().setNativeSaveError(null);
      if (saved) {
        onOpenChange(false);
      } else {
        setRetryFailed(true);
      }
    } finally {
      setRetrying(false);
    }
  };

  const askHearth = () => {
    onOpenChange(false);
    requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>("[data-hearth-composer] textarea")?.focus();
    });
  };

  const copyDetails = async () => {
    try {
      await navigator.clipboard.writeText(details);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-hearth-save-error-dialog>
        <DialogHeader>
          <DialogTitle>Couldn&apos;t save</DialogTitle>
          <DialogDescription>
            Your work is still open. Hearth keeps it on this device automatically, and the
            last try didn&apos;t go through. You can keep working — nothing on the screen is lost.
          </DialogDescription>
        </DialogHeader>
        <p className="rounded-md bg-muted/60 px-3 py-2 text-xs break-words text-muted-foreground">
          {details}
        </p>
        {retryFailed ? (
          <p role="status" className="text-xs text-destructive">
            That try didn&apos;t go through either. You can ask Hearth for help or copy the details.
          </p>
        ) : null}
        <DialogFooter className="sm:justify-between">
          <Button variant="outline" onClick={() => void copyDetails()} data-hearth-save-copy>
            {copied ? "Copied" : "Copy details"}
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button
              variant="outline"
              onClick={() => {
                const house = useEditorStore.getState().model;
                downloadText(`${slugName(house.name)}.hearth.json`, sharedCopyText(house), "application/json");
              }}
              data-hearth-save-download
            >
              Save a copy
            </Button>
            <Button variant="outline" onClick={askHearth} data-hearth-save-ask>
              Ask Hearth
            </Button>
            <Button onClick={() => void tryAgain()} disabled={retrying} data-hearth-save-retry>
              {retrying ? "Trying again…" : "Try again"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
