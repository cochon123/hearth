"use client";

import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { hasHouseToChange, starterPrompts } from "@/editor/ai/suggestions";
import { useBrand, useBrandName } from "@/shell/LayoutProvider";
import { useEditorStore } from "@/editor/store";
import { cn } from "@/lib/cn";
import { DRAFT_TAGLINE } from "./copy";

/** The opening question: what to build on an empty lot, what to change once there is a house. */
export function useStarterQuestion(): { title: string; prompts: string[] } {
  const model = useEditorStore((s) => s.model);
  return useMemo(
    () => ({
      title: hasHouseToChange(model) ? "What would you like to change?" : "What should this house become?",
      prompts: starterPrompts(model),
    }),
    [model],
  );
}

export function StarterPromptChips({
  prompts,
  onPickPrompt,
  className,
}: {
  prompts: readonly string[];
  onPickPrompt?: (prompt: string) => void;
  className?: string;
}) {
  return (
    <ul className={cn("flex flex-wrap justify-center gap-2", className)}>
      {prompts.map((prompt) => (
        <li key={prompt} className="max-w-full">
          <Button
            type="button"
            variant="chip"
            size="auto"
            // Long starters wrap on a narrow phone instead of running off the screen.
            className="max-w-full text-balance"
            onClick={() => onPickPrompt?.(prompt)}
          >
            {prompt}
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function DraftHero({
  onPickPrompt,
}: {
  onPickPrompt?: (prompt: string) => void;
}) {
  const { title, prompts } = useStarterQuestion();
  const brand = useBrand();
  const brandName = useBrandName();
  return (
    <div data-draft-hero className="flex flex-col items-center px-6 py-10 text-center">
      <brand.Mark size={56} className="rounded-xl" alt={brandName} />
      <h1 className="mt-6 font-heading text-3xl tracking-tight text-foreground sm:text-4xl">{title}</h1>
      <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">{DRAFT_TAGLINE}</p>
      <StarterPromptChips prompts={prompts} onPickPrompt={onPickPrompt} className="mt-8" />
    </div>
  );
}
