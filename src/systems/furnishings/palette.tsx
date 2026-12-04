"use client";

import { Button } from "@/components/ui/button";
import { useEditorSession } from "@/editor/session-context";
import { cn } from "@/lib/cn";
import {
  CATEGORY_LABELS,
  FURNISHING_CATEGORIES,
  specFor,
  typesIn,
} from "@/systems/furnishings/catalog";
import { CATEGORY_ICONS } from "./category-icons";
import { useFurnishingsPalette } from "./palette-state";

export function FurnishingsPalette() {
  const { api } = useEditorSession();
  const objectType = useFurnishingsPalette((s) => s.objectType);
  const setObjectType = useFurnishingsPalette((s) => s.setObjectType);

  return (
    <div className="grid gap-5">
      {FURNISHING_CATEGORIES.map((category) => {
        const Icon = CATEGORY_ICONS[category];
        return (
          <div key={category} className="grid gap-1.5">
            <span className="flex items-center gap-1.5 text-fine font-medium tracking-wide text-muted-foreground uppercase">
              <Icon className="size-3" />
              {CATEGORY_LABELS[category]}
            </span>
            <div className="grid grid-cols-1 gap-0.5">
              {typesIn(category).map((type) => {
                const spec = specFor(type);
                const on = objectType === type;
                return (
                  <Button variant="plain"
                    key={type}
                    type="button"
                    onClick={() => {
                      setObjectType(type);
                      api.setTool("furnishings.place");
                    }}
                    className={cn(
                      "flex items-start gap-2 rounded-md border px-2 py-1.5 text-left",
                      on
                        ? "border-accent/50 bg-accent/10"
                        : "border-transparent transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/5",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block text-ui text-foreground">{spec.label}</span>
                      <span className="block font-mono text-[10px] text-muted-foreground">{spec.spec}</span>
                    </span>
                  </Button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
