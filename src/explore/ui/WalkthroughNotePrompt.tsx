"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { useExploreStore } from "../store";
import { placeNote } from "./walkthrough-tools";

/** Short field that appears after pinning a spot, then sends the note in plain words. */
export function WalkthroughNotePrompt() {
  const draft = useExploreStore((s) => s.noteDraft);
  const [text, setText] = useState("");
  const [shown, setShown] = useState(draft);
  const field = useRef<HTMLInputElement>(null);
  // A new pinned spot starts with an empty note.
  if (shown !== draft) { setShown(draft); setText(""); }

  useEffect(() => {
    if (!draft) return;
    const id = window.requestAnimationFrame(() => field.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [draft]);

  if (!draft) return null;

  return (
    <form
      className="pointer-events-auto flex w-[min(100%,22rem)] items-center gap-2 rounded-2xl px-3 py-2"
      data-hearth-walkthrough-note
      onSubmit={(event) => {
        event.preventDefault();
        if (placeNote(useExploreStore.getState().shownVisit, draft, text)) setText("");
      }}
    >
      <Panel variant="glass-card" className="flex min-w-0 flex-1 items-center gap-2 rounded-2xl px-3 py-1.5">
        <input
          ref={field}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            useExploreStore.getState().setNoteDraft(null);
          }}
          placeholder="Leave a note here"
          aria-label="Leave a note here"
          className="min-w-0 flex-1 bg-transparent text-ui text-foreground outline-none placeholder:text-muted-foreground"
        />
        <Button
          type="submit"
          variant="plain"
          label="Pin"
          disabled={!text.trim()}
          className="shrink-0 rounded-full px-2.5 py-1 text-ui font-medium text-foreground/80 transition-colors hover:text-foreground disabled:opacity-40"
        >
          Pin
        </Button>
      </Panel>
    </form>
  );
}
