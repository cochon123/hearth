"use client";

import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/cn";
import { memo, useLayoutEffect, useRef } from "react";
import type { MentionKind } from "@/editor/chat/mention-chip";
import { MentionChipIcon } from "@/editor/chat/MentionChip";
import type { ComposerTriggerKind } from "./composer-logic";

export interface ComposerCommandMenuItem {
  id: string;
  label: string;
  hint: string;
  kind?: MentionKind;
  ids?: string[];
}

export const ComposerCommandMenu = memo(function ComposerCommandMenu(props: {
  items: ComposerCommandMenuItem[];
  triggerKind: ComposerTriggerKind | null;
  isLoading?: boolean;
  activeItemId: string | null;
  onHighlightedItemChange: (itemId: string | null) => void;
  onSelect: (item: ComposerCommandMenuItem) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!props.activeItemId || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(
      `[data-composer-item-id="${CSS.escape(props.activeItemId)}"]`,
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [props.activeItemId]);

  const empty =
    props.triggerKind === "mention"
      ? "Nothing matches that name."
      : "Nothing matches that shortcut.";

  return (
    <Command className="rounded-xl border border-border/60 bg-popover/95 shadow-md" shouldFilter={false}>
      <div ref={listRef} className="max-h-64 overflow-y-auto">
        {props.items.length > 0 ? (
          <CommandList>
            <CommandGroup>
              {props.items.map((item) => (
                <CommandItem
                  key={item.id}
                  value={item.id}
                  data-composer-item-id={item.id}
                  className={cn(props.activeItemId === item.id && "bg-muted")}
                  onMouseMove={() => {
                    if (props.activeItemId !== item.id) props.onHighlightedItemChange(item.id);
                  }}
                  onMouseDown={(event) => event.preventDefault()}
                  onSelect={() => props.onSelect(item)}
                >
                  {item.kind ? (
                    <MentionChipIcon
                      kind={item.kind}
                      ids={item.ids}
                      className="size-3.5 text-muted-foreground"
                    />
                  ) : null}
                  <span className="min-w-0 max-w-[45%] truncate font-medium">{item.label}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">
                    {item.hint}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        ) : (
          <p className="px-3 py-3 text-muted-foreground text-xs">
            {props.isLoading ? "Looking…" : empty}
          </p>
        )}
      </div>
    </Command>
  );
});
