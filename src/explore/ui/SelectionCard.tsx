"use client";

import { LoaderCircle, Palette, Layers, Trash2, X } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import "@hearth/words/walkthrough";
import { useWords } from "@/words/use-words";
import { readDressingPick } from "@hearth/look/props/dressing-selection";
import { dressingCommand } from "@/agent/tools/dressing";
import { FINISH_MATERIALS } from "@/systems/finishes/catalog";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { glowRunFor } from "@/editor/chat/composer/glow-run";
import { useEditorStore } from "@/editor/store";
import { usePanelStore } from "@/editor/shell/panel-store";
import type { ExploreHit } from "../contracts";
import { surfaceFinishChoices } from "../panel-presets";
import { pickInWalkthrough } from "../pick";
import { useExploreStore } from "../store";
import { currentFinish, describePicked, type CurrentFinish } from "./labels";
import { openColorPanel, openMaterialPanel } from "./quick-panels";
import { useLookPreview } from "./use-look-preview";
import { useSelectionChatStore } from "./selection-chat-store";

const ACTION =
  "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-ui font-medium whitespace-nowrap outline-none transition-[color,background-color,transform] duration-(--duration-quick) ease-out focus-visible:ring-2 focus-visible:ring-ring/70 active:scale-[0.97] [&_svg]:size-3.5";

/** What the person clicked, in plain words, with the few things they can do about it. */
export function SelectionCard() {
  const w = useWords();
  const picked = useExploreStore((s) => s.picked);
  const model = useEditorStore((s) => s.model);
  const readOnly = useEditorStore((s) => Boolean(s.readOnlyHouses[s.model.id]));
  const visit = useExploreStore((s) => s.shownVisit);
  const floating = useSelectionChatStore((s) => s.floating);
  const run = useSelectionChatStore((s) => s.run);
  // For a moment after a tap on the floor, a second tap goes through to the view (to walk there) instead of landing on this card.
  const settling = useExploreStore((s) => s.settlingTap);
  const setComposerHost = useSelectionChatStore((s) => s.setComposerHost);
  // With the chat beside the view, the conversation itself shows Hearth working.
  const busy = floating && Boolean(run && (!picked || picked === run.picked));
  const view = useMemo(() => {
    if (!picked) return null;
    const described = describePicked(visit, picked);
    const target: ExploreHit = described.surface ? { ...picked, surface: described.surface } : picked;
    const finish = described.placement ? currentFinish(model, target) : null;
    // What this part can be made of: one sensible material (a mirror's glass) leaves nothing to pick.
    const choices = finish && target.surface ? surfaceFinishChoices(model, target.elementId, target.surface, { x: target.point[0] * 1000, y: target.point[2] * 1000 }).options : [];
    return { described, target, decoration: readDressingPick(picked.elementId), finish, choices };
  }, [model, visit, picked]);

  if (!view && !busy) return null;
  const { described, target, finish, decoration, choices } = view ?? { described: { title: run!.title, detail: null, placement: null }, target: run!.picked, finish: null, decoration: null, choices: [] };
  const canChange = described.placement !== null && finish !== null;
  const canPick = choices.length > 1;
  const canTakeColour = choices.some((id) => FINISH_MATERIALS[id].tintable);
  // Beside the chat the card has no composer, so a piece without a finish leaves nothing to show.
  if (!floating && !busy && !finish && !decoration) return null;

  return (
    <Panel
      as="aside"
      variant="glass-card"
      aria-label={busy ? "Hearth is working" : "What you clicked"}
      data-hearth-selection-bubble
      data-working={busy ? "true" : undefined}
      style={{ width: busy ? "max-content" : "24rem", height: busy ? "2.25rem" : "auto" }}
      className={cn(
        "t-resize relative max-w-full overflow-hidden motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-(--duration-fast)",
        busy ? "rounded-full" : "rounded-2xl",
        settling ? "pointer-events-none [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_input]:pointer-events-auto [&_textarea]:pointer-events-auto" : "pointer-events-auto",
      )}
    >
      {/* The message box rides in this card, so the pick's light runs around the card. */}
      {floating && !busy && picked ? (
        <span key={glowRunFor(picked)} aria-hidden data-hearth-composer-glow className="composer-glow" />
      ) : null}
      {busy ? (
        <Button
          type="button"
          variant="plain"
          aria-label="Open conversation"
          label="Open conversation"
          onClick={revealConversation}
          className="flex h-full items-center gap-2 px-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
        >
          <LoaderCircle aria-hidden className="size-3.5 shrink-0 motion-safe:animate-spin" />
          <span role="status" className="truncate text-ui leading-none">
            Working on {run!.title.toLowerCase()}…
          </span>
        </Button>
      ) : null}
      <div hidden={busy} className="flex flex-col gap-1 px-3.5 py-3">
        {finish || decoration ? (
          <>
            <div className="flex items-center gap-3">
              {finish ? <FinishSwatch finish={finish} /> : null}
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-foreground/80">
                  {described.title}
                  {described.detail ? <span className="font-normal text-muted-foreground"> · {described.detail}</span> : null}
                </p>
                {finish ? <p className="truncate text-xs text-muted-foreground">{finish.label}</p> : null}
              </div>
              <Button
                type="button"
                variant="plain"
                aria-label="Close"
                label="Close"
                onClick={() => pickInWalkthrough(null)}
                className="-mr-1 inline-flex size-6 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70"
              >
                <X className="size-4" />
              </Button>
            </div>
            {decoration && !readOnly ? (
              <div className="mt-2">
                <ActionButton icon={<Trash2 />} onClick={() => {
                  const editor = useEditorStore.getState();
                  const edit = dressingCommand(editor.model, decoration.roomId, { piece: decoration }, true);
                  if (edit) editor.dispatch(edit, `Remove ${decoration.label.toLowerCase()}`);
                  pickInWalkthrough(null);
                }}>
                  {w.t("walkthrough:removeDecoration")}
                </ActionButton>
              </div>
            ) : null}
            {canChange && (finish.tintable || canPick) ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {finish.tintable ? (
                  <ActionButton onClick={() => openColorPanel(model, target)} icon={<Palette />}>
                    Colour
                  </ActionButton>
                ) : null}
                {canPick ? (
                  <ActionButton onClick={() => openMaterialPanel(model, target)} icon={<Layers />}>
                    Material
                  </ActionButton>
                ) : null}
              </div>
            ) : null}
            {canChange && canPick && canTakeColour && !finish.tintable ? (
              <Button
                type="button"
                variant="plain"
                label="Choose a finish that takes colour"
                onClick={() => openMaterialPanel(model, target)}
                className="mt-1 w-fit rounded-sm text-left text-xs text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/70"
              >
                Choose a finish that takes colour
              </Button>
            ) : null}
          </>
        ) : null}
        {/* Beside the chat, the conversation keeps its own composer; the card only offers the quick changes. */}
        {floating ? <div ref={setComposerHost} data-hearth-card-composer inert={busy ? true : undefined} className="pointer-events-auto w-full" /> : null}
      </div>
    </Panel>
  );
}

function ActionButton({ onClick, icon, children }: { onClick: () => void; icon: ReactNode; children: string }) {
  return (
    <Button type="button" variant="plain" label={children} onClick={onClick} className={cn(ACTION, "bg-foreground/8 text-foreground hover:bg-foreground/14")}>
      {icon}
      {children}
    </Button>
  );
}

function FinishSwatch({ finish }: { finish: CurrentFinish }) {
  const preview = useLookPreview(finish.materialId, finish.tintable ? finish.color : undefined, 64);
  return (
    <span
      aria-hidden
      className="relative size-8 shrink-0 overflow-hidden rounded-lg border border-foreground/15"
      style={{ background: finish.color }}
    >
      {preview ? (
        <img src={preview} alt="" className="absolute inset-0 size-full object-cover" draggable={false} />
      ) : null}
    </span>
  );
}

function revealConversation() {
  const panel = usePanelStore.getState();
  if (panel.byProjectId[panel.activeProjectId]?.canvasExpanded) panel.setCanvasExpanded(false);
  else panel.setCanvasOpen(false);
}
