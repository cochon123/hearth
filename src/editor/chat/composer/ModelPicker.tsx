"use client";

// Structure and behavior adapted from T3 Code's ProviderModelPicker.
// MIT license: licenses/T3-Code.txt.
import type { HearthModelInfo } from "@/agent/contracts";
import {
  modelSelectionForCatalog,
  offeredProviders,
  PROVIDER_LABELS,
  resolveStudioModel,
  selectedModelLabel,
  prettyModelName,
  type HearthProviderInfo,
  type StudioProviderId,
} from "@/agent/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { AlertCircleIcon, ChevronDownIcon, LoaderCircleIcon, SearchIcon, SparklesIcon, StarIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { ProviderIcon } from "./ProviderIcon";
import {
  cyclePickerSection,
  isPickerSectionDisabled,
  lockedProviderTooltip,
  modelsForPickerSection,
  pickerSectionLabel,
  type ModelPickerSection,
} from "./model-picker";
import { scoreModelPickerSearch } from "./model-picker-search";

const FAVORITES_KEY = "hearth.model-favorites.v1";

function readFavorites(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const value = JSON.parse(window.localStorage.getItem(FAVORITES_KEY) ?? "[]") as unknown;
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function statusText(provider: HearthProviderInfo): string {
  if (provider.status === "loading") return `Checking ${provider.label}…`;
  if (!provider.installed) return `${provider.label} isn’t installed on this computer.`;
  return provider.message ?? `Connect ${provider.label} to see its available models.`;
}

export function ModelPicker({
  models, providers, value, open, onOpenChange, onChange, onRefreshProvider, onConnectProvider, disabled, lockedProvider = null,
}: {
  models: ReadonlyArray<HearthModelInfo>;
  providers: ReadonlyArray<HearthProviderInfo>;
  value: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onChange: (modelId: string) => void;
  onRefreshProvider: (provider: StudioProviderId) => void;
  onConnectProvider: (provider: StudioProviderId) => void;
  disabled?: boolean;
  lockedProvider?: StudioProviderId | null;
}) {
  const resolved = resolveStudioModel(value, models);
  const activeProvider = lockedProvider ?? resolved.provider;
  const [section, setSection] = useState<ModelPickerSection>(activeProvider);
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState<string[]>(readFavorites);
  const searchRef = useRef<HTMLInputElement>(null);
  const effectiveSection = isPickerSectionDisabled(section, lockedProvider) ? activeProvider : section;

  const providerById = useMemo(() => new Map(providers.map((provider) => [provider.id, provider])), [providers]);
  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const visible = useMemo(() => {
    const groupFavorites = !query.trim() && effectiveSection !== "favorites";
    return modelsForPickerSection(models, effectiveSection, favoriteSet, lockedProvider)
      .filter((model) => !model.hidden && (!model.isLegacy || query.trim().length > 0 || favoriteSet.has(model.id)))
      .flatMap((model) => {
        const provider = model.provider ?? "codex";
        const score = scoreModelPickerSearch({
          driverKind: provider,
          providerDisplayName: PROVIDER_LABELS[provider],
          name: model.displayName,
          isFavorite: favoriteSet.has(model.id),
        }, query);
        return score === null ? [] : [{ model, score }];
      })
      // Stable sort keeps each provider's own order; favorites lead a provider's list when not searching.
      .sort((a, b) => a.score - b.score || (groupFavorites ? Number(favoriteSet.has(b.model.id)) - Number(favoriteSet.has(a.model.id)) : 0))
      .map(({ model }) => model);
  }, [effectiveSection, favoriteSet, lockedProvider, models, query]);

  const sectionProvider = effectiveSection === "favorites" ? undefined : providerById.get(effectiveSection);
  const setupNeeded = sectionProvider && sectionProvider.status !== "ready";
  const setOpen = (next: boolean) => {
    setQuery("");
    if (next) {
      const landed = lockedProvider ?? modelSelectionForCatalog(value, models, providers).provider;
      setSection(landed);
      if (landed !== "codex") onRefreshProvider(landed);
    }
    onOpenChange?.(next);
  };
  const chooseModel = (modelId: string, provider: StudioProviderId) => {
    if (lockedProvider && provider !== lockedProvider) return;
    onChange(modelId);
    setOpen(false);
  };
  const chooseSection = (id: ModelPickerSection) => {
    if (isPickerSectionDisabled(id, lockedProvider)) return;
    setSection(id);
    setQuery("");
    if (id !== "favorites" && id !== "codex") onRefreshProvider(id);
    requestAnimationFrame(() => searchRef.current?.focus());
  };
  const toggleFavorite = (modelId: string) => {
    setFavorites((current) => {
      const next = current.includes(modelId) ? current.filter((id) => id !== modelId) : [...current, modelId];
      window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
      return next;
    });
  };
  const sections: ModelPickerSection[] = ["favorites", ...offeredProviders(providers, activeProvider).map((provider) => provider.id)];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" disabled={disabled} className="min-w-0 max-w-[12rem] shrink gap-1.5 text-muted-foreground" aria-label="Choose an AI model">
          <ProviderIcon provider={resolved.provider} className="size-4 shrink-0" />
          <span className="truncate @max-sm/composer:sr-only">{selectedModelLabel(value, models)}</span>
          <ChevronDownIcon className="size-3.5 opacity-70 @max-sm/composer:hidden" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="h-[21.625rem] w-[22.5rem] flex-row gap-0 overflow-hidden p-0" data-model-picker-content data-locked-provider={lockedProvider ?? undefined}>
        <TooltipProvider delayDuration={0}>
          <div className="relative flex w-11 shrink-0 flex-col gap-1 overflow-y-auto bg-muted/20 p-1" aria-label="AI providers">
            {sections.map((id, index) => {
              const provider = id === "favorites" ? undefined : providerById.get(id);
              const active = effectiveSection === id;
              const locked = isPickerSectionDisabled(id, lockedProvider);
              const label = pickerSectionLabel(id);
              return (
                <div key={id} className="relative">
                  {index === 1 ? <div className="mb-1 border-t border-border/70" /> : null}
                  {active ? <span className="absolute -right-1 top-1/2 z-10 h-5 w-0.75 -translate-y-1/2 rounded-l-full bg-primary" /> : null}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="flex w-full">
                        <Button variant="plain" type="button" aria-label={label} aria-pressed={active} aria-disabled={locked} disabled={locked}
                          data-provider-section={id} data-provider-locked={locked ? "true" : undefined}
                          onClick={() => chooseSection(id)}
                          className={cn("relative flex aspect-square w-full items-center justify-center rounded-md transition-colors hover:bg-background/80 focus-visible:bg-background/80 focus-visible:outline-none", (provider?.status === "unavailable" || locked) && "opacity-45", locked && "cursor-not-allowed hover:bg-transparent")}
                        >
                          {id === "favorites" ? <StarIcon className="size-5 fill-current" /> : <ProviderIcon provider={id} className="size-5" />}
                          {provider?.status === "loading" ? <LoaderCircleIcon className="absolute right-0 top-0 size-3 animate-spin rounded-full bg-popover text-muted-foreground" />
                            : provider?.status === "setup" ? <SparklesIcon className="absolute right-0 top-0 size-3 rounded-full bg-popover text-amber-500" /> : null}
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="left" sideOffset={8}>{locked ? lockedProviderTooltip(label) : label}</TooltipContent>
                  </Tooltip>
                </div>
              );
            })}
          </div>

          <div className="flex min-w-0 flex-1 flex-col overflow-hidden border-l border-border/60 bg-popover">
            <div className="px-2 pt-2">
              <div className="flex items-center gap-2 border-b border-border/70 pb-2.5 focus-within:border-ring">
                <SearchIcon className="size-4 shrink-0 text-muted-foreground opacity-70" />
                <input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setOpen(false);
                    if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && !query) {
                      setSection(cyclePickerSection(sections, effectiveSection, event.key === "ArrowLeft" ? -1 : 1, lockedProvider));
                    }
                  }}
                  placeholder="Search models..." aria-label="Search models"
                  className="h-6.5 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
              </div>
            </div>

            <div className="hearth-overlay-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 pl-2">
              {visible.length ? visible.map((model) => {
                const provider = model.provider ?? "codex";
                const active = model.id === resolved.id || model.id === value;
                const favorite = favoriteSet.has(model.id);
                return (
                  <div key={model.id} className="group relative">
                    <Button variant="plain" type="button" disabled={Boolean(model.unavailable)} onClick={() => chooseModel(model.id, provider)}
                      className={cn("flex w-full min-w-0 items-center gap-3 rounded-lg px-2.5 py-2.5 pr-16 text-left transition-colors hover:bg-foreground/[0.035] focus-visible:bg-foreground/[0.035] focus-visible:outline-none", active && "bg-foreground/[0.045]", model.unavailable && "cursor-not-allowed opacity-50")}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 text-xs font-medium leading-snug">
                          <span className="truncate">{prettyModelName(model)}</span>
                          {model.badge === "new" ? <Badge className="h-4 px-1 text-micro">New</Badge> : null}
                        </span>
                        {(effectiveSection === "favorites" || query) ? <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground/70"><ProviderIcon provider={provider} className="size-3" />{PROVIDER_LABELS[provider]}</span>
                          : model.description ? <span className="mt-1 block truncate text-xs text-muted-foreground/70">{model.description}</span> : null}
                      </span>
                    </Button>
                    <Button variant="plain" type="button" aria-label={favorite ? "Remove from favorites" : "Add to favorites"} aria-pressed={favorite} onClick={() => toggleFavorite(model.id)}
                      className={cn("absolute inset-y-0 right-2 my-auto flex size-7 items-center justify-center rounded-full text-muted-foreground opacity-0 transition hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100", favorite && "bg-amber-500/10 text-amber-600 opacity-100 dark:text-amber-400")}
                    ><StarIcon className={cn("size-3.5", favorite && "fill-current")} /></Button>
                  </div>
                );
              }) : <div className="flex h-full flex-col items-center justify-center px-4 text-center text-xs text-muted-foreground">{effectiveSection === "favorites" ? "Favorite models appear here." : query ? "No models found" : "No models available"}</div>}
            </div>

            {setupNeeded ? (
              <div className="border-t border-border/70 p-2.5 text-xs">
                <div className="flex gap-2 text-muted-foreground">
                  {sectionProvider.status === "loading" ? <LoaderCircleIcon className="mt-0.5 size-3.5 shrink-0 animate-spin" /> : <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" />}
                  <span className="line-clamp-3">{statusText(sectionProvider)}</span>
                </div>
                <div className="mt-1 flex gap-3 pl-5.5">
                  {sectionProvider.installed ? <Button type="button" variant="link" size="xs" className="h-auto p-0" disabled={sectionProvider.status === "loading"} onClick={() => onConnectProvider(sectionProvider.id)}>Connect {sectionProvider.label}</Button> : null}
                  <Button type="button" variant="link" size="xs" className="h-auto p-0" disabled={sectionProvider.status === "loading"} onClick={() => onRefreshProvider(sectionProvider.id)}>Check again</Button>
                </div>
              </div>
            ) : null}
          </div>
        </TooltipProvider>
      </PopoverContent>
    </Popover>
  );
}
