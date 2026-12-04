"use client";

import { CircleAlertIcon } from "lucide-react";
import { memo } from "react";
import { Button } from "@/components/ui/button";
import { classifyRuntimeNotice, runtimeNoticeRepeatLabel } from "@/core/validation";
import { RETRY_LABEL } from "./copy";

export const ThreadErrorBanner = memo(function ThreadErrorBanner({
  error,
  title,
  suggestion,
  repeats,
  actionLabel,
  onRetry,
  onDismiss,
}: {
  error: string | null;
  title?: string;
  suggestion?: string;
  repeats?: number;
  actionLabel?: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}) {
  if (!error && !title) return null;
  const notice = classifyRuntimeNotice({ message: error ?? title ?? "" });
  const heading = title ?? notice.title;
  const body = error ?? notice.body;
  const next = suggestion ?? notice.suggestion;
  const repeat = runtimeNoticeRepeatLabel(repeats ?? 1);
  return (
    <div
      role="alert"
      data-thread-error
      className="mx-auto w-fit max-w-[min(48rem,calc(100%-2rem))] rounded-xl border border-destructive/30 bg-destructive/8 px-3 py-2"
    >
      <div className="flex items-start gap-2">
        <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium leading-snug text-destructive">{heading}</p>
          {body && body !== heading ? (
            <p className="hearth-overlay-scroll mt-0.5 max-h-24 overflow-y-auto text-sm leading-relaxed break-words text-destructive/90">{body}</p>
          ) : null}
          {next ? <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{next}</p> : null}
          {repeat ? <p className="mt-1 text-micro tracking-wide text-muted-foreground uppercase">{repeat}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onRetry ? (
            <Button type="button" variant="ghost" size="xs" onClick={onRetry}>
              {actionLabel ?? RETRY_LABEL}
            </Button>
          ) : null}
          {onDismiss ? (
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={onDismiss}>
              ×
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
});
