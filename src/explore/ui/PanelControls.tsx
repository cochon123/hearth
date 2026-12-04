"use client";

import { Check, Palette } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { PanelTitle } from "@/components/ui/panel";
import { FINISH_MATERIALS, finishesFor, type FinishMaterialId } from "@/systems/finishes/catalog";
import { useEditorStore } from "@/editor/store";
import type { ExplorePanel, PanelControl, PanelValue } from "../contracts";
import { runPanelControl } from "../panel-actions";
import { ColorPicker } from "./ColorPicker";
import { COLOR_SWATCHES, normalizeHex, readableOn } from "./color";
import { formatSliderValue } from "./format";
import { useLiveValue } from "./primitives";
import { useLookPreview } from "./use-look-preview";

type Control<T extends PanelControl["type"]> = Extract<PanelControl, { type: T }>;

/** Runs one commit and keeps the plain-words reason when it did not go through. */
function useCommit(panel: ExplorePanel, control: PanelControl) {
  const [message, setMessage] = useState<string | null>(null);
  const commit = (value: PanelValue) => {
    const result = runPanelControl(panel, control, value);
    setMessage(result.ok ? null : (result.message ?? "That did not work."));
  };
  return { commit, message };
}

function Message({ text }: { text: string | null }) {
  return text ? (
    <p role="status" className="text-xs text-destructive">
      {text}
    </p>
  ) : null;
}

function Label({ children, id }: { children: string; id?: string }) {
  return (
    <PanelTitle id={id} size="fine">
      {children}
    </PanelTitle>
  );
}

/** One control of a panel, whoever made it. */
export function PanelControlView({ panel, control, hideLabel }: { panel: ExplorePanel; control: PanelControl; hideLabel?: boolean }) {
  switch (control.type) {
    case "note":
      return <p className="text-xs leading-relaxed text-muted-foreground">{control.text}</p>;
    case "color":
      return <ColorControl panel={panel} control={control} hideLabel={hideLabel} />;
    case "finish":
      return <FinishControl panel={panel} control={control} hideLabel={hideLabel} />;
    case "slider":
      return <SliderControl panel={panel} control={control} />;
    case "choice":
      return <ChoiceControl panel={panel} control={control} />;
    case "toggle":
      return <ToggleControl panel={panel} control={control} />;
    case "button":
      return <ButtonControl panel={panel} control={control} />;
  }
}

function ColorControl({ panel, control, hideLabel }: { panel: ExplorePanel; control: Control<"color">; hideLabel?: boolean }) {
  const { commit, message } = useCommit(panel, control);
  const [mixing, setMixing] = useState(false);
  const current = control.value ? (normalizeHex(control.value) ?? control.value) : undefined;
  // The person's own quick panels get the full curated palette; the design partner's choice of swatches is kept as it made it.
  const offered = panel.createdBy === "ai" && control.swatches ? control.swatches : COLOR_SWATCHES.map((s) => s.hex);
  const swatches = offered.map((hex) => normalizeHex(hex) ?? hex);
  const names = new Map(COLOR_SWATCHES.map((s) => [s.hex, s.name]));
  const picked = current ? swatches.includes(current) : false;
  return (
    <div className="flex flex-col gap-2">
      {hideLabel ? null : <Label>{control.label}</Label>}
      <div role="radiogroup" aria-label={control.label} className="grid grid-cols-8 gap-1.5">
        {swatches.map((hex) => {
          const active = hex === current;
          return (
            <Button
              key={hex}
              variant="plain"
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={names.get(hex) ?? hex}
              label={names.get(hex) ?? hex}
              title={names.get(hex) ?? hex}
              onClick={() => commit(hex)}
              className={cn(
                "relative aspect-square rounded-full border border-foreground/15 outline-none transition-transform duration-(--duration-quick) ease-out hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring/70 active:scale-95",
                active && "ring-2 ring-foreground/70 ring-offset-2 ring-offset-background",
              )}
              style={{ background: hex }}
            >
              {active ? <Check className="absolute inset-0 m-auto size-3" style={{ color: readableOn(hex) }} /> : null}
            </Button>
          );
        })}
      </div>
      <Button
        variant="plain"
        type="button"
        aria-expanded={mixing}
        label={mixing ? "Hide the mixer" : picked || !current ? "Mix your own" : "Your own colour"}
        onClick={() => setMixing((open) => !open)}
        className="inline-flex w-fit items-center gap-1.5 rounded-md py-0.5 text-xs text-muted-foreground outline-none transition-colors duration-(--duration-quick) ease-out hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70"
      >
        <Palette className="size-3.5" />
        {mixing ? "Hide the mixer" : picked || !current ? "Mix your own" : "Your own colour"}
        {!picked && current ? (
          <span aria-hidden className="size-3.5 rounded-full border border-foreground/15" style={{ background: current }} />
        ) : null}
      </Button>
      {mixing ? <ColorPicker value={current ?? "#cccccc"} onCommit={commit} /> : null}
      <Message text={message} />
    </div>
  );
}

function FinishControl({ panel, control, hideLabel }: { panel: ExplorePanel; control: Control<"finish">; hideLabel?: boolean }) {
  const { commit, message } = useCommit(panel, control);
  const options = control.options ?? finishesFor(control.placement);
  return (
    <div className="flex flex-col gap-2">
      {hideLabel ? null : <Label>{control.label}</Label>}
      <div role="radiogroup" aria-label={control.label} className="grid grid-cols-3 gap-x-2 gap-y-2.5">
        {options.map((id) => (
          <FinishChip key={id} id={id} active={id === control.value} onPick={() => commit(id)} />
        ))}
      </div>
      <Message text={message} />
    </div>
  );
}

function FinishChip({ id, active, onPick }: { id: FinishMaterialId; active: boolean; onPick: () => void }) {
  const material = FINISH_MATERIALS[id];
  const preview = useLookPreview(id);
  return (
    <Button
      variant="plain"
      type="button"
      role="radio"
      aria-checked={active}
      label={material.label}
      onClick={onPick}
      className="group flex flex-col gap-1 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
    >
      <span
        className={cn(
          "relative block aspect-[4/3] w-full overflow-hidden rounded-lg border border-foreground/12 transition-[box-shadow,transform] duration-(--duration-quick) ease-out group-hover:scale-[1.03] group-active:scale-[0.98]",
          active && "ring-2 ring-foreground/70 ring-offset-2 ring-offset-background",
        )}
        style={{ background: material.defaultColor }}
      >
        {preview ? (
          <img src={preview} alt="" className="absolute inset-0 size-full object-cover" draggable={false} />
        ) : null}
        {active ? (
          <span className="absolute right-1 bottom-1 flex size-4 items-center justify-center rounded-full bg-background text-foreground shadow-sm">
            <Check className="size-3" />
          </span>
        ) : null}
      </span>
      <span className="line-clamp-2 text-fine leading-tight text-foreground/85">{material.label}</span>
    </Button>
  );
}

function SliderControl({ panel, control }: { panel: ExplorePanel; control: Control<"slider"> }) {
  const model = useEditorStore((s) => s.model);
  const { commit, message } = useCommit(panel, control);
  const [shown, setShown] = useLiveValue(control.value ?? control.min);
  const labelId = `${panel.id}:${control.id}`;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <Label id={labelId}>{control.label}</Label>
        <span className="font-mono text-xs text-foreground/80 tabular-nums" aria-live="polite">
          {formatSliderValue(model, control.unit, shown)}
        </span>
      </div>
      <Field
        variant="slider"
        label={control.label}
        value={shown}
        min={control.min}
        max={control.max}
        step={control.step}
        onChange={setShown}
        onCommit={(next) => {
          setShown(next);
          commit(next);
        }}
      />
      <Message text={message} />
    </div>
  );
}

function ChoiceControl({ panel, control }: { panel: ExplorePanel; control: Control<"choice"> }) {
  const { commit, message } = useCommit(panel, control);
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{control.label}</Label>
      <Field variant="choice" label={control.label} options={control.options} value={control.value} onChange={commit} />
      <Message text={message} />
    </div>
  );
}

function ToggleControl({ panel, control }: { panel: ExplorePanel; control: Control<"toggle"> }) {
  const { commit, message } = useCommit(panel, control);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-3">
        <span className="text-ui text-foreground/90">{control.label}</span>
        <Field variant="switch" label={control.label} checked={control.value ?? false} onCheckedChange={commit} />
      </div>
      <Message text={message} />
    </div>
  );
}

function ButtonControl({ panel, control }: { panel: ExplorePanel; control: Control<"button"> }) {
  const { commit, message } = useCommit(panel, control);
  return (
    <div className="flex flex-col gap-1">
      <Button
        type="button"
        size="sm"
        variant={control.tone === "primary" ? "default" : "secondary"}
        className="w-full"
        onClick={() => commit(true)}
      >
        {control.label}
      </Button>
      <Message text={message} />
    </div>
  );
}
