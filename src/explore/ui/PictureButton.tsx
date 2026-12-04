"use client";

import { Camera, Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEditorStore } from "@/editor/store";
import { captureExploreView, useExploreStore } from "../store";
import { describeDaylight } from "./format";
import { Button } from "@/components/ui/button";
import { useExploreUiStore } from "./ui-store";

/** Large enough to print or send; the view is drawn at the screen's own size, so a phone gives less. */
const PICTURE_EDGE = 2560;
const SAVED_MS = 2200;

/** A file name a person would keep: the house, and the light it was taken in. */
export function pictureName(house: string, hours: number): string {
  const name = (house.trim() || "House").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return `${name} - ${describeDaylight(hours).toLowerCase()}.jpg`;
}

async function toFile(dataUrl: string, name: string): Promise<File> {
  const blob = await (await fetch(dataUrl)).blob();
  return new File([blob], name, { type: "image/jpeg" });
}

/** Hand the picture over: the phone's share sheet where there is one, otherwise a saved file. */
async function deliver(file: File): Promise<void> {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (matchMedia("(pointer: coarse)").matches && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file] });
      return;
    } catch (error) {
      // Closing the share sheet is a choice, not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Take a picture of what is on screen, as a visitor would with their phone. */
export function PictureButton({ labelClass }: { labelClass: string }) {
  const [state, setState] = useState<"idle" | "busy" | "saved" | "failed">("idle");
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const take = async () => {
    if (state === "busy") return;
    setState("busy");
    const view = await captureExploreView(PICTURE_EDGE);
    if (!view) {
      setState("failed");
    } else {
      useExploreUiStore.getState().flashShutter();
      const hours = useExploreStore.getState().timeOfDay;
      try {
        await deliver(await toFile(view, pictureName(useEditorStore.getState().model.name, hours)));
        setState("saved");
      } catch {
        setState("failed");
      }
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), SAVED_MS);
  };

  const saved = state === "saved";
  return (
    <>
      <Button
        type="button"
        variant="hud"
        aria-label="Take a picture of this view"
        label={saved ? "Saved" : state === "failed" ? "Try again" : "Photo"}
        title="Take a picture of this view"
        data-active={saved}
        disabled={state === "busy"}
        onClick={() => void take()}
        className={labelClass}
      >
        {saved ? <Check /> : <Camera />}
        {saved ? "Saved" : state === "failed" ? "Try again" : "Photo"}
      </Button>
      <span role="status" className="sr-only">
        {saved ? "Picture saved" : state === "failed" ? "The picture did not come out" : ""}
      </span>
    </>
  );
}
