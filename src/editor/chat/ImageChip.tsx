"use client";

import { Button } from "@/components/ui/button";
import { ImageIcon } from "lucide-react";
import { cn } from "@/lib/cn";

export function formatPictureSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A picture placed inside the words of a message: a small preview, its name and its size. */
export function ImageChip({
  src,
  name,
  bytes,
  surface = "chat",
  onOpen,
  className,
}: {
  src?: string;
  name: string;
  bytes: number;
  surface?: "chat" | "composer";
  onOpen?: () => void;
  className?: string;
}) {
  const size = formatPictureSize(bytes);
  const body = (
    <>
      {src ? (
        // Pasted pictures are data URLs; next/image does not apply.
        <img src={src} alt="" className="block size-[1.15em] shrink-0 rounded-[0.25em] object-cover" />
      ) : (
        <ImageIcon className="block size-[1em] shrink-0 opacity-75" aria-hidden />
      )}
      <span className="max-w-48 truncate leading-tight">{name}</span>
      {size ? <span className="shrink-0 leading-tight text-muted-foreground tabular-nums">{size}</span> : null}
    </>
  );
  const chipClass = cn(
    "inline-flex h-[1.6em] max-w-full items-center gap-[0.35em] rounded-[0.45em] border border-border bg-background/60 px-[0.4em] align-middle font-medium leading-none text-foreground",
    surface === "composer" ? "text-[0.86em] select-none" : "text-xs",
    className,
  );
  if (!onOpen) {
    return (
      <span className={chipClass} data-image-chip="" title={name}>
        {body}
      </span>
    );
  }
  return (
    <Button variant="plain"
      type="button"
      className={cn(chipClass, "cursor-zoom-in transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/8")}
      data-image-chip=""
      title={name}
      aria-label={`View ${name}`}
      onClick={onOpen}
    >
      {body}
    </Button>
  );
}
