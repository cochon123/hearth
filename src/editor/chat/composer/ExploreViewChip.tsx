"use client";

import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useEditorStore } from "@/editor/store";
import { useExploreStore } from "@/explore/store";

/**
 * Shown only while walking through the house: whether Hearth gets a picture of
 * the view with the next message.
 */
export function ExploreViewChip({ disabled }: { disabled?: boolean }) {
  const exploring = useEditorStore((s) => s.viewMode) === "explore";
  const include = useExploreStore((s) => s.includeView);
  const setInclude = useExploreStore((s) => s.setIncludeView);
  if (!exploring) return null;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="quiet"
          size="sm"
          aria-pressed={include}
          disabled={disabled}
          onClick={() => setInclude(!include)}
          // The same square, stroke and corner as Attach beside it; on, it is tinted blue like the Send button,
          // off, it is the quiet crossed-out eye. At a narrow width it is the icon alone.
          className={cn(
            "shrink-0 rounded-lg @max-lg/composer:size-7 @max-lg/composer:px-0 @max-lg/composer:pointer-coarse:size-touch",
            include && "bg-select/15 text-select hover:bg-select/20 hover:text-select aria-pressed:bg-select/15 aria-pressed:text-select",
          )}
        >
          {include ? <Eye /> : <EyeOff />}
          <span className="@max-lg/composer:sr-only">Your view</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">Hearth sees what you see when you send</TooltipContent>
    </Tooltip>
  );
}
