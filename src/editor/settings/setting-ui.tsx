"use client";

import { Button } from "@/components/ui/button";
import { useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/cn";

export function SettingsSection({
  title,
  children,
  id,
}: {
  title: string;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className="space-y-2.5">
      <div className="px-3 sm:px-4">
        <h2 className="flex min-h-7 items-center text-sm font-normal tracking-[-0.005em] text-foreground/70">
          {title}
        </h2>
      </div>
      <div className="relative overflow-visible rounded-xl border border-border/60 bg-card/40 text-foreground shadow-xs/5 [&>*+*]:border-t [&>*+*]:border-border/50 [&>[data-slot=settings-row]]:rounded-none">
        {children}
      </div>
    </section>
  );
}

/** The anchor a settings row is found by when the dialog opens on it. */
export function settingsRowId(row: string): string {
  return `settings-row-${row}`;
}

export function SettingsRow({
  title,
  description,
  control,
  id,
}: {
  title: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
  id?: string;
}) {
  return (
    <div
      id={id}
      data-slot="settings-row"
      className="rounded-xl px-3 py-3 transition-colors duration-(--duration-quick) ease-out data-[focused=true]:bg-foreground/[0.04] sm:px-4"
    >
      <div className="flex flex-col gap-3 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(10rem,auto)] sm:items-center sm:gap-8">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="text-sm font-medium tracking-[-0.005em] text-foreground">{title}</h3>
          {description ? (
            <p className="max-w-xl text-sm leading-[1.45] text-muted-foreground/80">
              {description}
            </p>
          ) : null}
        </div>
        {control ? (
          <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto sm:justify-end">
            {control}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function SettingsToggle({
  checked,
  onCheckedChange,
  label,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <Button variant="plain"
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      label={label}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors duration-150 ease-out",
        checked ? "bg-select" : "bg-muted",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0 size-5 rounded-full bg-white shadow transition-transform duration-150 ease-out",
          checked ? "translate-x-[22px]" : "translate-x-0.5",
        )}
      />
    </Button>
  );
}

interface SettingsSelectOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export function SettingsSelect<T extends string>({
  value,
  onChange,
  options,
  label,
  placeholder,
  className,
  disabled,
}: {
  value: string;
  onChange: (value: T) => void;
  options: readonly SettingsSelectOption<T>[];
  label: string;
  placeholder?: string;
  className: string;
  disabled?: boolean;
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v as T)} disabled={disabled}>
      <SelectTrigger className={className} aria-label={label}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A text field that saves on Enter or when it loses focus. */
export function CommitInput({
  value,
  onCommit,
  placeholder,
  label,
  className,
}: {
  value: string;
  onCommit: (value: string) => void;
  placeholder?: string;
  label: string;
  className?: string;
}) {
  // The caller keys this by `value`, so a new saved value starts a fresh draft.
  const [draft, setDraft] = useState(value);
  const commit = () => {
    if (draft.trim() !== value) onCommit(draft.trim());
  };
  return (
    <Input
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
      aria-label={label}
      className={className}
    />
  );
}
