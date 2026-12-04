"use client";

import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

function useAction(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<void> | void) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function RenameHouseDialog({
  house,
  onClose,
  onRename,
}: {
  house: { id: string; name: string } | null;
  onClose: () => void;
  onRename: (id: string, name: string) => Promise<void> | void;
}) {
  return (
    <Dialog open={house != null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-[400px]" data-hearth-rename-house>
        {house ? <RenameForm key={house.id} house={house} onClose={onClose} onRename={onRename} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({
  house,
  onClose,
  onRename,
}: {
  house: { id: string; name: string };
  onClose: () => void;
  onRename: (id: string, name: string) => Promise<void> | void;
}) {
  const [name, setName] = useState(house.name);
  const { busy, error, run } = useAction(onClose);
  const valid = name.trim().length > 0;
  const submit = () => {
    if (valid) void run(() => onRename(house.id, name));
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Rename house</DialogTitle>
        <DialogDescription>Its conversations and plans stay just as they are.</DialogDescription>
      </DialogHeader>
      <Input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        }}
        aria-label="House name"
      />
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" disabled={!valid || busy} onClick={submit}>
          {busy ? <LoaderCircle className="animate-spin" /> : null}
          Rename
        </Button>
      </DialogFooter>
    </>
  );
}

export function DeleteHouseDialog({
  house,
  onClose,
  onDelete,
}: {
  house: { id: string; name: string } | null;
  onClose: () => void;
  onDelete: (id: string) => Promise<void> | void;
}) {
  const { busy, error, run } = useAction(onClose);
  return (
    <Dialog open={house != null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-[400px]" data-hearth-delete-house>
        <DialogHeader>
          <DialogTitle>Delete {house ? `“${house.name}”` : "house"}?</DialogTitle>
          <DialogDescription>
            The house and all of its conversations will be gone for good.
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={() => house && void run(() => onDelete(house.id))}
          >
            {busy ? <LoaderCircle className="animate-spin" /> : null}
            Delete house
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
