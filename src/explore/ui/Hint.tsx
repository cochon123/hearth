"use client";

import { Footprints, Hand, Keyboard, Lightbulb, MapPin, MousePointer2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { gettingAround, useMoveHand, type MoveIcon } from "./how-to-move";
import { useExploreStore } from "../store";
import { useExploreUiStore } from "./ui-store";
import { usePresence } from "./use-presence";

const VISIBLE_MS = 8000;
const FADE_MS = 600;
/** Walking this far, or turning this much, shows the person has found how to move. */
const LEARNED_MOVE_M = 1.5;
const LEARNED_TURN_RAD = 0.6;

/** One quiet line of how to get around, shown the first time and then remembered as seen. */
export function FirstVisitHint({ enabled }: { enabled: boolean }) {
  const dismissed = useExploreUiStore((s) => s.hintDismissed);
  const dismiss = useExploreUiStore((s) => s.dismissHint);
  const [fading, setFading] = useState(false);
  const hand = useMoveHand();
  const active = enabled && !dismissed;

  useEffect(() => {
    if (!active) return;
    const fade = window.setTimeout(() => setFading(true), VISIBLE_MS);
    const done = window.setTimeout(dismiss, VISIBLE_MS + FADE_MS);
    return () => {
      window.clearTimeout(fade);
      window.clearTimeout(done);
      setFading(false);
    };
  }, [active, dismiss]);

  // Once the person has looked around or walked somewhere, they have the idea: the card fades without waiting.
  useEffect(() => {
    if (!active) return;
    let start = useExploreStore.getState().pose;
    return useExploreStore.subscribe((state) => {
      const pose = state.pose;
      if (!pose) return;
      start ??= pose;
      const moved = Math.hypot(pose.position[0] - start.position[0], pose.position[2] - start.position[2]);
      const turned = Math.abs(Math.atan2(Math.sin(pose.yaw - start.yaw), Math.cos(pose.yaw - start.yaw)));
      if (moved > LEARNED_MOVE_M || turned > LEARNED_TURN_RAD) setFading(true);
    });
  }, [active]);
  useEffect(() => {
    if (!fading || !active) return;
    const done = window.setTimeout(dismiss, FADE_MS);
    return () => window.clearTimeout(done);
  }, [fading, active, dismiss]);

  const mounted = usePresence(active, FADE_MS);
  if (!mounted) return null;

  return (
    <Panel
      variant="glass"
      role="note"
      className={cn(
        "pointer-events-auto flex max-w-full items-center gap-2 rounded-[1.4rem] py-1.5 pr-1.5 pl-4 text-ui text-foreground/85 transition-opacity ease-out motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-(--duration-slow)",
        fading || !active ? "opacity-0" : "opacity-100",
      )}
      style={{ transitionDuration: `${FADE_MS}ms` }}
    >
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {gettingAround(hand).map((line) => (
          <li key={line.text} className="flex items-center gap-1.5 text-pretty">
            <span aria-hidden className="text-muted-foreground [&_svg]:size-3.5">
              {ICONS[line.icon]}
            </span>
            {line.text}
          </li>
        ))}
      </ul>
      <Button
        type="button"
        variant="plain"
        aria-label="Got it, hide this tip"
        label="Got it, hide this tip"
        onClick={dismiss}
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70"
      >
        <X className="size-3.5" />
      </Button>
    </Panel>
  );
}

const ICONS: Record<MoveIcon, React.ReactNode> = {
  drag: <Hand />,
  stick: <Footprints />,
  go: <MapPin />,
  keys: <Keyboard />,
  door: <MousePointer2 />,
  light: <Lightbulb />,
};
