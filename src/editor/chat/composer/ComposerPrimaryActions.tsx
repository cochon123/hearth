"use client";

import { Button } from "@/components/ui/button";
import { ArrowUp, Square } from "lucide-react";
import { memo, type PointerEventHandler } from "react";
import type { ComposerActionState } from "./composer-actions";

const preventPointerFocus: PointerEventHandler<HTMLElement> = (event) => {
  event.preventDefault();
};

export const ComposerPrimaryActions = memo(function ComposerPrimaryActions({
  state,
  sendEnabled,
  onSend,
  onSteer,
  onStop,
  stopping,
  compact = false,
}: {
  compact?: boolean;
  state: ComposerActionState;
  sendEnabled: boolean;
  onSend: () => void;
  onSteer: () => void;
  onStop: () => void;
  stopping: boolean;
}) {
  if (state === "waiting") {
    return (
      <p className="px-1 text-muted-foreground text-xs" data-composer-waiting>
        Waiting for you
      </p>
    );
  }

  const sendButton = (
    <Button
      type="button"
      variant="select"
      size={compact ? "icon-sm" : "icon"}
      className="rounded-full"
      onPointerDown={preventPointerFocus}
      onClick={state === "stop-and-steer" ? onSteer : onSend}
      disabled={!sendEnabled && state !== "stop-and-steer"}
      aria-label={state === "stop-and-steer" ? "Send now" : "Send"}
      familiar
    >
      <ArrowUp strokeWidth={2.2} />
    </Button>
  );

  if (state === "send") return sendButton;

  return (
    <div className="flex items-center gap-1.5">
      <Button
        type="button"
        variant="danger"
        size="icon"
        className="rounded-full"
        onPointerDown={preventPointerFocus}
        onClick={onStop}
        aria-label={stopping ? "Stopping" : "Stop"}
        familiar
      >
        <Square className="size-3 fill-current" />
      </Button>
      {stopping ? <span className="text-xs text-muted-foreground">Stopping…</span> : null}
      {state === "stop-and-steer" ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="rounded-full"
          onPointerDown={preventPointerFocus}
          onClick={onSteer}
        >
          Send now
        </Button>
      ) : null}
    </div>
  );
});
