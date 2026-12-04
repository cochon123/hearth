"use client";

import {
  ChevronDown,
  EyeOff,
  History,
  LogOut,
  MoreHorizontal,
  Ruler,
  ScanEye,
  Sofa,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Panel, PanelTitle } from "@/components/ui/panel";
import { Field } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { walkthrough } from "@hearth/words/walkthrough";
import { useArrangement } from "@/shell/LayoutProvider";
import { useWords } from "@/words/use-words";
import {
  XRAY_LAYERS,
  type XrayLayer,
} from "../contracts";
import { useExploreStore } from "../store";
import { DaylightControl, POPOVER } from "./Daylight";
import { useBeforePress } from "./before-press";
import { PictureButton } from "./PictureButton";
import { useLeaveExplore } from "./use-leave-explore";
import { useExploreUiStore } from "./ui-store";
import { toggleTape } from "./walkthrough-tools";

const XRAY_LAYER_LABEL: Readonly<Record<XrayLayer, string>> = {
  get dimensions() { return walkthrough.t("xrayLayer.dimensions"); },
  get rooms() { return walkthrough.t("xrayLayer.rooms"); },
  get openings() { return walkthrough.t("xrayLayer.openings"); },
  get levels() { return walkthrough.t("xrayLayer.levels"); },
  get structure() { return walkthrough.t("xrayLayer.structure"); },
  get plumbing() { return walkthrough.t("xrayLayer.plumbing"); },
  get electrical() { return walkthrough.t("xrayLayer.electrical"); },
  get hvac() { return walkthrough.t("xrayLayer.hvac"); },
};

function Tip({ label, shortcut, children }: { label: string; shortcut?: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={8}>
        {label}
        {shortcut ? <Kbd className="bg-background/20 text-background">{shortcut}</Kbd> : null}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Every button says what it does: a word beside the icon, or under it on a
 * phone, where the row turns into tall touch targets.
 */
function labeled(narrow: boolean): string {
  return narrow
    ? "h-auto w-12 flex-col gap-0.5 rounded-xl py-1 text-[10px] font-medium leading-none"
    : "w-auto gap-1.5 px-2.5 text-ui font-medium";
}

/** Below this the secondary buttons fold into one "More" button, so the row never outgrows the view. */
const INLINE_MIN_PX = 880;

/**
 * The few things you do to the view itself, as a quiet row of named buttons:
 * the light and a picture first, then the ways of looking, then leaving.
 * Where the row would not fit, the ways of looking fold under "More".
 */
export function ViewControls({ narrow }: { narrow: boolean }) {
  const w = useWords();
  const { leave } = useLeaveExplore();
  const width = useExploreUiStore((s) => s.view.width);
  const folded = narrow || (width > 0 && width < INLINE_MIN_PX);
  const look = labeled(narrow);
  return (
    <Panel
      variant="glass"
      role="toolbar"
      aria-label={w.t("walkthrough:toolbar")}
      className={cn("pointer-events-auto flex items-center gap-0.5 p-1", narrow ? "rounded-2xl" : "rounded-full")}
    >
      <DaylightControl labelClass={look} narrow={narrow} />
      <PictureButton labelClass={look} />
      <span aria-hidden className="mx-1 h-4 w-px bg-border" />
      <XrayControl narrow={narrow} />
      {folded ? (
        <MoreControl narrow={narrow} />
      ) : (
        <>
          <MeasureButton narrow={narrow} />
          <BeforeButton narrow={narrow} />
          <FurnitureButton narrow={narrow} />
          <ClearViewButton />
        </>
      )}
      <span aria-hidden className="mx-1 h-4 w-px bg-border" />
      <Tip label={w.t("walkthrough:backTip")} shortcut="Esc Esc">
        <Button
          type="button"
          variant="hud"
          onClick={leave}
          aria-label={w.t("walkthrough:leaveName")}
          label={w.t("walkthrough:leave")}
          className={look}
        >
          <LogOut />
          {w.t("walkthrough:leave")}
        </Button>
      </Tip>
    </Panel>
  );
}

/** "Before" as a line in the "More" menu: it taps and holds exactly as the button in the row does. */
function BeforeRow() {
  const w = useWords();
  const { comparing, props } = useBeforePress();
  return (
    <Button type="button" variant="hud-row" data-active={comparing} label={comparing ? w.t("walkthrough:backToNow") : w.t("walkthrough:seeBefore")} {...props}>
      <History />
      {comparing ? w.t("walkthrough:backToNow") : w.t("walkthrough:seeBefore")}
    </Button>
  );
}

/** The ways of looking that did not fit in the row, each as a full line. */
function MoreControl({ narrow }: { narrow: boolean }) {
  const w = useWords();
  const [open, setOpen] = useState(false);
  const measuring = useExploreStore((s) => s.tool === "measure");
  const empty = useExploreStore((s) => s.empty);
  const setEmpty = useExploreStore((s) => s.setEmpty);
  const hasBefore = useExploreStore((s) => s.hasBefore);
  const comparing = useExploreStore((s) => s.comparing);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="hud" aria-label={w.t("walkthrough:moreName")} label={w.t("walkthrough:more")} title={w.t("walkthrough:moreName")} data-active={measuring || empty || comparing} className={labeled(narrow)}>
          <MoreHorizontal />
          {w.t("walkthrough:more")}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={10} collisionPadding={12} className={cn(POPOVER, "w-60 gap-0.5 p-1.5")}>
        <Button
          type="button"
          variant="hud-row"
          data-active={measuring}
          label={measuring ? w.t("walkthrough:tapeAway") : w.t("walkthrough:measureDistance")}
          onClick={() => {
            setOpen(false);
            toggleTape();
          }}
        >
          <Ruler />
          {measuring ? w.t("walkthrough:tapeAway") : w.t("walkthrough:measureDistance")}
        </Button>
        {hasBefore || comparing ? <BeforeRow /> : null}
        <Button type="button" variant="hud-row" data-active={empty} label={empty ? w.t("walkthrough:showFurnitureName") : w.t("walkthrough:hideFurnitureName")} onClick={() => setEmpty(!empty)}>
          <Sofa />
          {empty ? w.t("walkthrough:showFurnitureName") : w.t("walkthrough:hideFurnitureName")}
        </Button>
        {narrow ? null : (
          <Button
            type="button"
            variant="hud-row"
            label={w.t("walkthrough:hideButtons")}
            onClick={() => {
              setOpen(false);
              useExploreUiStore.getState().setClearView(true);
            }}
          >
            <EyeOff />
            {w.t("walkthrough:hideButtons")}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Tuck every control away so the person can just look; H brings them back. */
function ClearViewButton() {
  const w = useWords();
  const toggle = useExploreUiStore((s) => s.toggleClearView);
  return (
    <Tip label={w.t("walkthrough:hideControlsName")} shortcut="H">
      <Button
        type="button"
        variant="hud"
        aria-label={w.t("walkthrough:hideControlsName")}
        label={w.t("walkthrough:hideControls")}
        className={labeled(false)}
        onClick={(event) => {
          // The button is about to disappear; keep the keys for walking working on the view.
          event.currentTarget.closest<HTMLElement>("[data-hearth-explore-root]")?.focus({ preventScroll: true });
          toggle();
        }}
      >
        <EyeOff />
        {w.t("walkthrough:hideControls")}
      </Button>
    </Tip>
  );
}

function XrayControl({ narrow }: { narrow: boolean }) {
  const w = useWords();
  const on = useExploreStore((s) => s.xray.on);
  const toggle = useExploreStore((s) => s.toggleXray);
  const { xrayOptions } = useArrangement();
  return (
    <div className="flex items-center">
      <Tip label={on ? w.t("walkthrough:xrayOn") : w.t("walkthrough:xray")} shortcut="X">
        <Button
          type="button"
          variant="hud"
          aria-pressed={on}
          aria-label={w.t("walkthrough:xray")}
          label={w.t("walkthrough:xray")}
          data-active={on}
          onClick={toggle}
          className={cn(labeled(narrow), xrayOptions && "rounded-r-md")}
        >
          <ScanEye />
          {w.t("walkthrough:xray")}
        </Button>
      </Tip>
      {xrayOptions ? (
        <Popover>
          <Tip label={w.t("walkthrough:xrayOptions")}>
            <PopoverTrigger asChild>
              <Button type="button" variant="hud" aria-label={w.t("walkthrough:xrayOptions")} label={w.t("walkthrough:xrayOptions")} className="-ml-px h-8 w-5 rounded-l-md">
                <ChevronDown className="size-3!" />
              </Button>
            </PopoverTrigger>
          </Tip>
          <PopoverContent align="end" sideOffset={10} collisionPadding={12} className={POPOVER}>
            <XrayOptions />
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}

function XrayOptions() {
  const w = useWords();
  const xray = useExploreStore((s) => s.xray);
  const setXray = useExploreStore((s) => s.setXray);
  const toggleLayer = (layer: XrayLayer, on: boolean) =>
    setXray({ layers: on ? [...xray.layers, layer] : xray.layers.filter((l) => l !== layer) });
  const [shownOpacity, setShownOpacity] = useState<number | null>(null);
  const opacity = Math.round((shownOpacity ?? xray.wallOpacity) * 100);
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <span className="text-ui font-medium">{w.t("walkthrough:xray")}</span>
        <Field variant="switch" label={w.t("walkthrough:xray")} checked={xray.on} onCheckedChange={(on) => setXray({ on })} />
      </div>
      <div className="flex flex-col gap-1.5">
        <PanelTitle size="fine">{w.t("walkthrough:xrayShow")}</PanelTitle>
        {XRAY_LAYERS.map((layer) => (
          <div key={layer} className="flex items-center justify-between gap-3">
            <span className="text-ui text-foreground/85">{XRAY_LAYER_LABEL[layer]}</span>
            <Field variant="switch" label={XRAY_LAYER_LABEL[layer]} checked={xray.layers.includes(layer)} onCheckedChange={(on) => toggleLayer(layer, on)} />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between">
          <PanelTitle size="fine">{w.t("walkthrough:walls")}</PanelTitle>
          <span className="font-mono text-xs text-foreground/80 tabular-nums">{opacity}%</span>
        </div>
        <Field
          variant="slider"
          label={w.t("walkthrough:wallOpacity")}
          value={opacity}
          min={0}
          max={100}
          step={1}
          onChange={(v) => {
            setShownOpacity(v / 100);
            setXray({ wallOpacity: v / 100 });
          }}
          onCommit={() => setShownOpacity(null)}
        />
      </div>
      <Field
        variant="choice"
        label={w.t("walkthrough:whichFloors")}
        value={xray.scope}
        options={[
          { label: w.t("walkthrough:thisFloor"), value: "level" },
          { label: w.t("walkthrough:allFloors"), value: "all" },
        ]}
        onChange={(scope) => setXray({ scope })}
      />
    </>
  );
}

function MeasureButton({ narrow }: { narrow: boolean }) {
  const w = useWords();
  const active = useExploreStore((s) => s.tool === "measure");
  return (
    <Tip label={active ? w.t("walkthrough:tapeAway") : w.t("walkthrough:tape")} shortcut="T">
      <Button type="button" variant="hud" aria-pressed={active} aria-label={w.t("walkthrough:tape")} label={w.t("walkthrough:measure")} data-active={active} onClick={toggleTape} className={labeled(narrow)}>
        <Ruler />
        {w.t("walkthrough:measure")}
      </Button>
    </Tip>
  );
}

/**
 * See the house as it was before the last change: a tap shows it until the
 * next tap, and holding shows it only while held. Nothing to look at until
 * the house has changed, so there is no button until then.
 */
function BeforeButton({ narrow }: { narrow: boolean }) {
  const w = useWords();
  const hasBefore = useExploreStore((s) => s.hasBefore);
  const { comparing, props } = useBeforePress();
  if (!hasBefore && !comparing) return null;
  return (
    <Tip label={comparing ? w.t("walkthrough:backToNowTip") : w.t("walkthrough:beforeTip")}>
      <Button
        type="button"
        variant="hud"
        aria-label={comparing ? w.t("walkthrough:backToNow") : w.t("walkthrough:seeBefore")}
        label={comparing ? w.t("walkthrough:backToNow") : w.t("walkthrough:before")}
        data-active={comparing}
        className={labeled(narrow)}
        {...props}
      >
        <History />
        {comparing ? w.t("walkthrough:backToNow") : w.t("walkthrough:before")}
      </Button>
    </Tip>
  );
}

function FurnitureButton({ narrow }: { narrow: boolean }) {
  const w = useWords();
  const empty = useExploreStore((s) => s.empty);
  const setEmpty = useExploreStore((s) => s.setEmpty);
  return (
    <Tip label={empty ? w.t("walkthrough:furnitureBackTip") : w.t("walkthrough:noFurnitureTip")}>
      <Button
        type="button"
        variant="hud"
        aria-pressed={empty}
        aria-label={empty ? w.t("walkthrough:showFurnitureName") : w.t("walkthrough:hideFurnitureName")}
        label={empty ? w.t("walkthrough:showFurniture") : w.t("walkthrough:hideFurniture")}
        data-active={empty}
        onClick={() => setEmpty(!empty)}
        className={labeled(narrow)}
      >
        <Sofa />
        {empty ? w.t("walkthrough:showFurniture") : w.t("walkthrough:hideFurniture")}
      </Button>
    </Tip>
  );
}
