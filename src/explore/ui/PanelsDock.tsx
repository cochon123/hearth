"use client";

import { ChevronDown, SlidersHorizontal, Sparkles, X } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { thingLabel } from "./labels";
import type { ExplorePanel, PanelControl } from "../contracts";
import { useExploreStore } from "../store";
import { SCROLL } from "./hud-styles";
import { PanelControlView } from "./PanelControls";
import { useSelectionChatStore } from "./selection-chat-store";

/**
 * The one panel in the view, down the right edge (or as a sheet from the
 * bottom on a narrow screen). One at a time, so a colour never lands on the
 * wrong piece. While the chat is beside the view, a panel it shows under its
 * reply stays there instead.
 */
export function PanelsDock({ narrow }: { narrow: boolean }) {
  const panels = useExploreStore((s) => s.panels);
  const chatAway = useSelectionChatStore((s) => s.floating);
  const inChat = useSelectionChatStore((s) => s.panelsInChat);
  const panel = panels.at(-1);
  if (!panel || (!chatAway && inChat.includes(panel.id))) return null;

  return (
    <section
      aria-label="Panel"
      className={cn(
        "pointer-events-none flex min-h-0 flex-col pb-1",
        narrow ? "max-h-[min(58vh,28rem)]" : "max-h-full w-72 items-stretch",
        SCROLL,
      )}
    >
      <PanelCard key={panel.id} panel={panel} />
    </section>
  );
}

const isPicker = (control: PanelControl) => control.type === "color" || control.type === "finish";

/**
 * Pickers after the first (the "whole room" twin of a wall's own colour) are
 * tall, so they stay folded until asked for and the card keeps its calm.
 */
function ControlSlot({ panel, control, folded }: { panel: ExplorePanel; control: PanelControl; folded: boolean }) {
  const [open, setOpen] = useState(false);
  if (!folded || control.type === "note") return <PanelControlView panel={panel} control={control} />;
  return (
    <div className="flex flex-col gap-2 border-t border-border/60 pt-2.5">
      <Button
        type="button"
        variant="plain"
        aria-expanded={open}
        label={control.label}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between rounded-md text-ui font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
      >
        {control.label}
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform duration-(--duration-fast) ease-[var(--ease-smooth-out)]", !open && "-rotate-90")} />
      </Button>
      {open ? <PanelControlView panel={panel} control={control} hideLabel /> : null}
    </div>
  );
}

/** One panel: glass over the view, or a quiet card in the conversation like the plan check. */
export function PanelCard({ panel, inChat = false }: { panel: ExplorePanel; inChat?: boolean }) {
  const removePanel = useExploreStore((s) => s.removePanel);
  const visit = useExploreStore((s) => s.shownVisit);
  const anchor = panel.anchorId ? visit?.thingOf(panel.anchorId) : undefined;
  // The same panel can be drawn in the chat and the view at once.
  const titleId = useId();

  return (
    <Panel
      as="article"
      variant={inChat ? "bare" : "glass-card"}
      aria-labelledby={titleId}
      data-hearth-panel={panel.id}
      className={cn(
        "flex flex-col gap-3",
        inChat
          ? "mx-1 my-1 rounded-lg border border-border/60 px-3 py-2.5"
          : "pointer-events-auto rounded-2xl p-3.5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-2 motion-safe:duration-(--duration-fast)",
      )}
    >
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3
            id={titleId}
            className={cn("flex min-w-0 items-center gap-1.5 font-medium", inChat ? "text-xs text-foreground/80" : "text-sm")}
          >
            {inChat ? <SlidersHorizontal className="size-3.5 shrink-0" aria-hidden /> : null}
            <span className="truncate">{panel.title}</span>
          </h3>
          <div className="flex items-center gap-2 text-fine text-muted-foreground">
            {panel.createdBy === "ai" && !inChat ? (
              <span className="inline-flex items-center gap-1">
                <Sparkles className="size-3" aria-hidden />
                by Hearth
              </span>
            ) : null}
            {anchor && panel.anchorId ? (
              <Button
                type="button"
                variant="plain"
                onClick={() => useExploreStore.getState().requestNav({ kind: "element", elementId: panel.anchorId! })}
                className="max-w-full truncate rounded-sm underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/70"
              >
                about: {anchor.name?.trim() || thingLabel(anchor)}
              </Button>
            ) : null}
          </div>
        </div>
        <Button
          type="button"
          variant="hud"
          aria-label={`Close ${panel.title}`}
          label={`Close ${panel.title}`}
          onClick={() => removePanel(panel.id)}
          className={inChat ? "-mt-1 -mr-1.5 size-6 [&_svg]:size-3.5" : "-mt-1 -mr-1 size-7"}
        >
          <X />
        </Button>
      </header>
      {panel.controls.map((control, index) => (
        <ControlSlot key={control.id} panel={panel} control={control} folded={index > 0 && isPicker(control)} />
      ))}
    </Panel>
  );
}
