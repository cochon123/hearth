"use client";

import { Home, HousePlus, LoaderCircle, Square } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ChoiceCard } from "@/components/ui/choice-card";
import { PanelTitle } from "@/components/ui/panel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export type NewHouseStart = "scratch" | "sample";

const STARTS: { value: NewHouseStart; label: string; hint: string; Icon: typeof Home }[] = [
  { value: "scratch", label: "Empty", hint: "A blank plot to design from nothing.", Icon: Square },
  { value: "sample", label: "Default house", hint: "Start from a ready-made home.", Icon: Home },
];

export function NewStartDialog({
  open,
  onOpenChange,
  onNewProject,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNewProject: (name: string, start: NewHouseStart) => void | Promise<void>;
}) {
  const [name, setName] = useState("Untitled house");
  const [start, setStart] = useState<NewHouseStart>("scratch");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startProject = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onNewProject(name, start);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start a new house.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" data-hearth-new-menu>
        <DialogHeader>
          <DialogTitle>New house</DialogTitle>
          <DialogDescription>Your current house stays saved. Give this one a name to begin.</DialogDescription>
        </DialogHeader>
        <label className="grid gap-1.5">
          <PanelTitle>House name</PanelTitle>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void startProject();
              }
            }}
            aria-label="New house name"
          />
        </label>
        <div className="grid gap-1.5" role="radiogroup" aria-label="Starting point">
          <PanelTitle>Start from</PanelTitle>
          <div className="grid grid-cols-2 gap-2">
            {STARTS.map(({ value, label, hint, Icon }) => (
              <ChoiceCard
                key={value}
                role="radio"
                aria-checked={start === value}
                data-hearth-new-start={value}
                selected={start === value}
                icon={<Icon className="size-3.5" strokeWidth={1.8} />}
                title={label}
                body={hint}
                onClick={() => setStart(value)}
              />
            ))}
          </div>
        </div>
        {error ? (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={busy} onClick={() => void startProject()} data-hearth-new-project>
            {busy ? <LoaderCircle className="animate-spin" /> : <HousePlus />}
            {busy ? "Creating…" : "Create house"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
