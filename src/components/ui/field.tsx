"use client";

import { Slider as SliderPrimitive, Switch as SwitchPrimitive } from "radix-ui";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";

type SliderField = {
  variant: "slider";
  label: string;
  /** What a screen reader says for the value, when the bare number would mean little (a time, not 14.5). */
  valueText?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Live value while dragging (for a readout). */
  onChange?: (value: number) => void;
  onCommit: (value: number) => void;
  className?: string;
};

type SwitchField = {
  variant: "switch";
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
};

type ChoiceField<T extends string> = {
  variant: "choice";
  label: string;
  options: readonly { label: string; value: T }[];
  value: T | undefined;
  onChange: (value: T) => void;
};

/** A slider that tells the page about every move but only commits on release. */
function SliderControl({ label, valueText, value, min, max, step, onChange, onCommit, className }: Omit<SliderField, "variant">) {
  return (
    <SliderPrimitive.Root
      value={[value]}
      min={min}
      max={max}
      step={step ?? (max - min) / 100}
      onValueChange={([next]) => onChange?.(next ?? value)}
      onValueCommit={([next]) => onCommit(next ?? value)}
      className={cn("relative flex h-5 w-full touch-none items-center select-none", className)}
    >
      <SliderPrimitive.Track className="relative h-1 grow overflow-hidden rounded-full bg-foreground/15">
        <SliderPrimitive.Range className="absolute h-full rounded-full bg-foreground/70" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={label}
        aria-valuetext={valueText}
        className="block size-4 rounded-full border border-foreground/20 bg-background shadow-sm outline-none transition-transform duration-(--duration-quick) ease-out hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring/70 active:scale-95"
      />
    </SliderPrimitive.Root>
  );
}

function SwitchControl({ checked, onCheckedChange, label }: Omit<SwitchField, "variant">) {
  return (
    <SwitchPrimitive.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      aria-label={label}
      className="relative h-5 w-9 shrink-0 rounded-full bg-foreground/20 outline-none transition-colors duration-(--duration-quick) ease-out focus-visible:ring-2 focus-visible:ring-ring/70 data-[state=checked]:bg-select"
    >
      <SwitchPrimitive.Thumb className="block size-4 translate-x-0.5 rounded-full bg-background shadow-sm transition-transform duration-(--duration-quick) ease-[var(--ease-smooth-out)] data-[state=checked]:translate-x-[18px]" />
    </SwitchPrimitive.Root>
  );
}

function ChoiceControl<T extends string>({ label, options, value, onChange }: Omit<ChoiceField<T>, "variant">) {
  const even = options.length <= 3;
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(even ? "grid min-w-0 auto-cols-fr grid-flow-col gap-0.5 rounded-full bg-foreground/8 p-0.5" : "flex flex-wrap gap-1.5")}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Button
            key={option.value}
            type="button"
            role="radio"
            variant="choice"
            aria-checked={active}
            onClick={() => onChange(option.value)}
            className={cn(
              even ? "min-w-0 px-1 text-center" : "border border-border/70",
              active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              !even && active && "border-foreground/30",
            )}
          >
            {option.label}
          </Button>
        );
      })}
    </div>
  );
}

/**
 * One field: a slider, a switch, or a row of choices. The walkthrough's controls use these.
 */
export function Field<T extends string>(props: SliderField | SwitchField | ChoiceField<T>) {
  if (props.variant === "slider") return <SliderControl {...props} />;
  if (props.variant === "switch") return <SwitchControl {...props} />;
  return <ChoiceControl {...props} />;
}
