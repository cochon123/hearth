"use client";

import { Moon, Sun, Sunrise, Sunset } from "lucide-react";
import { RadioGroup } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { PanelTitle } from "@/components/ui/panel";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useExploreStore } from "../store";
import { describeDaylight, formatClock } from "./format";

/** The four moments of the day a visitor asks for first. */
export const DAYLIGHT_PRESETS = [
  { label: "Morning", hours: 8.5, icon: Sunrise },
  { label: "Midday", hours: 12.5, icon: Sun },
  { label: "Evening", hours: 18.5, icon: Sunset },
  { label: "Night", hours: 21.5, icon: Moon },
] as const;

/** A preset is "on" while the time is within an hour and a quarter of it, so the slider never leaves all four dark. */
const NEAR = 1.25;

function DaylightGlyph({ hours }: { hours: number }) {
  if (hours < 6.5) return <Sunrise />;
  if (hours < 17.5) return <Sun />;
  if (hours < 19.5) return <Sunset />;
  return <Moon />;
}

export const POPOVER = "w-64 gap-3.5 rounded-2xl bg-popover/88 p-3.5 backdrop-blur-xl";

/**
 * Change the light of the day from the view itself: four named moments and a
 * slider between them. The house answers at once, so a visitor sees the
 * morning sun or the evening lamps without leaving the visit.
 */
export function DaylightControl({ labelClass, narrow }: { labelClass: string; narrow: boolean }) {
  const hours = useExploreStore((s) => s.timeOfDay);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="hud" aria-label={`Daylight, now ${describeDaylight(hours).toLowerCase()}`} label="Daylight" title="Change the time of day" className={labelClass}>
          <DaylightGlyph hours={hours} />
          Daylight
        </Button>
      </PopoverTrigger>
      <PopoverContent align={narrow ? "center" : "start"} sideOffset={10} collisionPadding={12} className={POPOVER}>
        <DaylightPanel />
      </PopoverContent>
    </Popover>
  );
}

function DaylightPanel() {
  const hours = useExploreStore((s) => s.timeOfDay);
  const setTimeOfDay = useExploreStore((s) => s.setTimeOfDay);
  // The heading says the same word as the button that is lit.
  const near = DAYLIGHT_PRESETS.find((preset) => Math.abs(hours - preset.hours) <= NEAR);
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-ui font-medium">{near?.label ?? describeDaylight(hours)}</p>
        <span className="font-mono text-xs text-foreground/80 tabular-nums">{formatClock(hours)}</span>
      </div>
      {/* Arrow keys move between the four, as in any group of choices. */}
      <RadioGroup.Root
        aria-label="Time of day"
        value={near?.label ?? ""}
        onValueChange={(label) => {
          const preset = DAYLIGHT_PRESETS.find((p) => p.label === label);
          if (preset) setTimeOfDay(preset.hours);
        }}
        className="grid grid-cols-4 gap-1.5"
      >
        {DAYLIGHT_PRESETS.map(({ label, icon: Icon }) => (
          <RadioGroup.Item
            key={label}
            value={label}
            className="flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border border-border/70 px-1 py-2 text-fine font-medium text-foreground/80 outline-none transition-[color,background-color,border-color] duration-(--duration-quick) ease-out hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 data-[state=checked]:border-transparent data-[state=checked]:bg-select data-[state=checked]:text-select-foreground [&_svg]:size-4"
          >
            <Icon aria-hidden />
            {label}
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
      <div className="flex flex-col gap-1.5">
        <PanelTitle size="fine">Any time between</PanelTitle>
        <Field variant="slider" label="Time of day" valueText={formatClock(hours)} value={hours} min={5} max={22} step={0.25} onChange={setTimeOfDay} onCommit={setTimeOfDay} />
        <div className="flex justify-between text-fine text-muted-foreground">
          <span>Sunrise</span>
          <span>Late night</span>
        </div>
      </div>
    </>
  );
}
