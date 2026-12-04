"use client";

import { Moon, Sun, Sunrise, Sunset } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { EXPLORE_QUALITY_LABEL, type ExploreQuality } from "../contracts";
import { useExploreStore } from "../store";
import { formatClock, formatExposure } from "./format";

const DAYLIGHT_PRESETS = [
  { label: "Morning", hours: 8.5 },
  { label: "Midday", hours: 12.5 },
  { label: "Evening", hours: 18.5 },
  { label: "Night", hours: 21.5 },
];

const QUALITY_OPTIONS = (Object.keys(EXPLORE_QUALITY_LABEL) as ExploreQuality[]).map((value) => ({
  value,
  label: EXPLORE_QUALITY_LABEL[value],
}));

function sunGlyph(hours: number) {
  if (hours < 6.5) return <Sunrise />;
  if (hours < 17.5) return <Sun />;
  if (hours < 19.5) return <Sunset />;
  return <Moon />;
}

/** Time of day for the walkthrough, remembered between visits. */
export function DaylightSettingsControl() {
  const hours = useExploreStore((s) => s.timeOfDay);
  const setTimeOfDay = useExploreStore((s) => s.setTimeOfDay);
  return (
    <div className="flex w-full flex-col gap-2 sm:w-52">
      <p className="inline-flex items-center justify-end gap-1.5 font-mono text-xs text-foreground/85 tabular-nums [&_svg]:size-3.5">
        {sunGlyph(hours)}
        {formatClock(hours)}
      </p>
      <Field variant="slider" label="Time of day" value={hours} min={5} max={22} step={0.25} onChange={setTimeOfDay} onCommit={setTimeOfDay} />
      <div className="grid grid-cols-4 gap-1">
        {DAYLIGHT_PRESETS.map((preset) => (
          <Button
            key={preset.label}
            type="button"
            variant="plain"
            label={preset.label}
            onClick={() => setTimeOfDay(preset.hours)}
            className="rounded-full border border-border/70 px-1 py-1 text-xs text-foreground/80 outline-none transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70"
          >
            {preset.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** How heavy the walkthrough picture is on this computer. */
export function PictureSettingsControl() {
  const quality = useExploreStore((s) => s.quality);
  const setQuality = useExploreStore((s) => s.setQuality);
  return (
    <div className="flex w-full flex-col gap-1.5 sm:w-52">
      <Field variant="choice" label="Picture quality" options={QUALITY_OPTIONS} value={quality} onChange={setQuality} />
      <p className="text-fine text-muted-foreground">
        {quality === "smooth" ? "Lightest on your computer." : quality === "beautiful" ? "A good balance." : "Richest light, needs a strong computer."}
      </p>
    </div>
  );
}

/** Exposure offset for the walkthrough, remembered between visits. */
export function BrightnessSettingsControl() {
  const exposure = useExploreStore((s) => s.exposure);
  const setExposure = useExploreStore((s) => s.setExposure);
  return (
    <div className="flex w-full flex-col gap-1.5 sm:w-52">
      <p className="text-right font-mono text-xs text-foreground/80 tabular-nums">{formatExposure(exposure)}</p>
      <Field variant="slider" label="Brightness" value={exposure} min={-3} max={3} step={0.1} onChange={setExposure} onCommit={setExposure} />
      {exposure !== 0 ? (
        <Button
          type="button"
          variant="plain"
          label="Reset"
          onClick={() => setExposure(0)}
          className="self-end rounded-sm text-xs text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/70"
        >
          Reset
        </Button>
      ) : null}
    </div>
  );
}
