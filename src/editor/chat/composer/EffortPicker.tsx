"use client";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChevronDownIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { effortLabel } from "./model-picker";

export function EffortPicker({
  efforts,
  value,
  open,
  onOpenChange,
  onChange,
  disabled,
}: {
  efforts: ReadonlyArray<string>;
  value: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onChange: (effort: string) => void;
  disabled?: boolean;
}) {
  const label = effortLabel(value);
  const level = efforts.indexOf(value);
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          className="gap-1 text-muted-foreground"
          aria-label={`How careful to be: ${label}`}
        >
          <span className="hidden items-center gap-0.5 @max-lg/composer:flex" aria-hidden="true">
            {efforts.map((effort, index) => (
              <span
                key={effort}
                className={cn("size-1.5 rounded-full", index <= level ? "bg-foreground/70" : "bg-foreground/20")}
              />
            ))}
          </span>
          <span className="@max-lg/composer:sr-only">{label}</span>
          <ChevronDownIcon className="size-3.5 opacity-70 @max-lg/composer:hidden" />
        </Button>
      </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" className="min-w-44 w-auto">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {efforts.map((effort) => (
            <DropdownMenuRadioItem key={effort} value={effort}>
              {effortLabel(effort)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
