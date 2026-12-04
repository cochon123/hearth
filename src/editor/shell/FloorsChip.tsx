"use client";

import { Check, ChevronDown, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useEditorStore } from "@/editor/store";
import { viewModelOf } from "@/editor/view-line";
import { useWords } from "@/words/use-words";
import { cn } from "@/lib/cn";
import type { ReactNode } from "react";

/**
 * On a phone the floors are one button over the house, named by the floor it shows ("Ground floor", "All floors"), that opens the list. In Architect the layers are in the same list. The bar above
 * the house stays one row of the same height in every view.
 */
export function FloorsChip({ layers }: { layers?: ReactNode }) {
  const shownLevels = useEditorStore((s) => viewModelOf(s).levels);
  const active = useEditorStore((s) => s.activeLevelId);
  const setLevel = useEditorStore((s) => s.setLevel);
  const viewMode = useEditorStore((s) => s.viewMode);
  const showAllLevels = useEditorStore((s) => s.showAllLevels);
  const setShowAllLevels = useEditorStore((s) => s.setShowAllLevels);
  const layerStrip = layers != null;
  const w = useWords();
  const levels = [...shownLevels].sort((a, b) => a.order - b.order);
  const canShowAll = viewMode !== "plan" && levels.length > 1;
  const all = canShowAll && showAllLevels;
  const current = levels.find((l) => l.id === active) ?? levels[0];
  if (levels.length < 2 && !layerStrip) return null;
  const name = all ? w.t("shell:floors.allFloors") : (current?.name ?? "");

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="max-w-full min-w-0 bg-background/85 backdrop-blur-sm"
          aria-label={w.t("shell:floors.chip")}
          title={w.t("shell:floors.chip")}
          data-hearth-floors-chip
        >
          {layerStrip && levels.length < 2 ? <Layers /> : null}
          <span className="truncate">{layerStrip && levels.length < 2 ? w.t("shell:layers.label") : name}</span>
          <ChevronDown className="opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 gap-1">
        {canShowAll ? (
          <FloorRow label={w.t("shell:floors.allFloors")} on={all} onPick={() => setShowAllLevels(true)} />
        ) : null}
        {levels.map((level) => (
          <FloorRow
            key={level.id}
            label={level.name}
            on={(viewMode === "plan" || !showAllLevels) && level.id === current?.id}
            onPick={() => setLevel(level.id)}
          />
        ))}
        {layerStrip ? (
          <div className="mt-1 flex flex-col gap-1 border-t border-border/70 pt-2">
            {layers}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function FloorRow({ label, on, onPick }: { label: string; on: boolean; onPick: () => void }) {
  return (
    <Button type="button" variant="quiet" aria-pressed={on} onClick={onPick} className={cn("justify-between px-3", on && "text-select")}>
      <span className="truncate">{label}</span>
      {on ? <Check /> : null}
    </Button>
  );
}
