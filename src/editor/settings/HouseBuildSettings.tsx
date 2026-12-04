"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ASSEMBLY_PRESETS,
  GLAZING_LABELS,
  GLAZING_TYPES,
  isAssemblyPresetId,
  presetsFor,
  resolvedEnvelope,
  sizedPreset,
  type AssemblyUse,
  type GlazingType,
} from "@/core/envelope";
import { MM_PER_FOOT } from "@/core/geometry/units";
import { modelBounds } from "@/core/model/queries";
import type { DisplayUnits, HouseSettings } from "@/core/model/settings";
import {
  FOUNDATION_LABELS,
  FOUNDATION_TYPES,
  SOIL_LABELS,
  SOIL_TYPES,
  WASTE_LABELS,
  WASTE_OUTLETS,
  WATER_LABELS,
  WATER_SOURCES,
  hasLot,
  lotSize,
  rectangularLot,
  siteFoundation,
  siteNorthDeg,
  siteSetbacks,
  siteSoil,
  type HouseSite,
} from "@/core/site";
import { approvalCheck, engineeringCheck, type SignOffState } from "@/core/readiness";
import { useEditorStore } from "@/editor/store";
import { CommitInput, SettingsRow, SettingsSection, SettingsSelect, settingsRowId } from "./setting-ui";

/** Searchable rows for the lot and the build-ups, merged into the settings search. */
export const HOUSE_BUILD_ROWS = {
  lot: { section: "house", title: "Lot", terms: "site plot land parcel size width depth boundary property" },
  setbacks: { section: "house", title: "Setbacks", terms: "distance boundary zoning front side rear lot line" },
  north: { section: "house", title: "North", terms: "orientation compass sun facing direction" },
  ground: { section: "house", title: "Ground", terms: "soil clay sand rock foundation footing basement slab crawlspace" },
  services: { section: "house", title: "Water and waste", terms: "well septic sewer mains town water drainage" },
  walls: { section: "house", title: "Outside walls", terms: "insulation build-up layers timber frame masonry block envelope u-value" },
  roof: { section: "house", title: "Roof build-up", terms: "insulation loft attic rafters layers envelope u-value" },
  floor: { section: "house", title: "Lowest floor", terms: "slab insulation crawlspace layers envelope u-value" },
  windows: { section: "house", title: "Windows", terms: "glazing double triple single glass u-value" },
  engineer: { section: "house", title: "Engineer's check", terms: "structural engineer structure beams joists footings confirm checked sealed" },
  approval: { section: "house", title: "Building approval", terms: "permit planning building office council approval approved number reference consent" },
} as const;

type BuildRowId = keyof typeof HOUSE_BUILD_ROWS;

const AUTO = "auto";

const SETBACK_SIDES = [
  { key: "frontMm", label: "Front" },
  { key: "sideMm", label: "Side" },
  { key: "rearMm", label: "Rear" },
] as const;

/** Where "up" on the plan points, for people who think in compass words. */
const FACINGS: { label: string; bearing: number }[] = [
  { label: "North", bearing: 0 },
  { label: "North-east", bearing: 45 },
  { label: "East", bearing: 90 },
  { label: "South-east", bearing: 135 },
  { label: "South", bearing: 180 },
  { label: "South-west", bearing: 225 },
  { label: "West", bearing: 270 },
  { label: "North-west", bearing: 315 },
];

function toUnit(mm: number, units: DisplayUnits): string {
  const value = units === "imperial" ? mm / MM_PER_FOOT : mm / 1000;
  return String(Math.round(value * 10) / 10);
}

function fromUnit(text: string, units: DisplayUnits): number | null {
  const value = Number(text.replace(",", "."));
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(units === "imperial" ? value * MM_PER_FOOT : value * 1000);
}

function u(value: number): string {
  return value.toFixed(2);
}

/**
 * Something only the person can say happened: an engineer's check or the
 * building office's approval. It counts once they give who checked it, or
 * the approval number; Hearth adds the date and what it was given for.
 */
function SignOffControl({
  state,
  recorded,
  placeholder,
  action,
  label,
  onRecord,
  onClear,
}: {
  state: SignOffState;
  recorded?: string;
  placeholder: string;
  action: string;
  label: string;
  onRecord: (value: string) => void;
  onClear: () => void;
}) {
  const [draft, setDraft] = useState(state === "outdated" ? (recorded ?? "") : "");
  if (state === "confirmed") {
    return (
      <Button type="button" variant="ghost" size="sm" onClick={onClear}>
        Clear
      </Button>
    );
  }
  const value = draft.trim();
  return (
    <form
      className="flex w-full items-center gap-2 sm:w-auto"
      onSubmit={(e) => {
        e.preventDefault();
        if (value) onRecord(value);
      }}
    >
      <Input
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        aria-label={label}
        className="min-w-0 flex-1 sm:w-44"
      />
      <Button type="submit" variant="outline" size="sm" disabled={!value}>
        {action}
      </Button>
    </form>
  );
}

export function HouseBuildSettings({
  show,
  units,
  updateHouse,
}: {
  show: (id: BuildRowId) => boolean;
  units: DisplayUnits;
  updateHouse: (settings: HouseSettings, label: string) => void;
}) {
  const model = useEditorStore((s) => s.model);
  const site = model.settings?.site;
  const unit = units === "imperial" ? "ft" : "m";
  const envelope = resolvedEnvelope(model);
  const setbacks = siteSetbacks(site);
  const lot = hasLot(site) ? lotSize(site) : null;

  const patchSite = (patch: Partial<HouseSite>, label: string) => updateHouse({ site: patch }, label);

  const setLot = (widthMm: number | null, depthMm: number | null) => {
    if (!widthMm || !depthMm) return;
    const bounds = modelBounds(model) ?? { minX: 0, minY: 0, maxX: 10000, maxY: 8000 };
    patchSite(rectangularLot(bounds, widthMm, depthMm, setbacks), "Lot");
  };

  const pickAssembly = (use: AssemblyUse, value: string) => {
    const label = HOUSE_BUILD_ROWS[use === "wall" ? "walls" : use].title;
    if (value === AUTO) {
      updateHouse({ envelope: { [use]: undefined } }, label);
      return;
    }
    if (!isAssemblyPresetId(value)) return;
    updateHouse({ envelope: { [use]: sizedPreset(value, envelope.climate) } }, label);
  };

  const assemblyRow = (id: "walls" | "roof" | "floor", use: AssemblyUse) => {
    const chosen = model.settings?.envelope?.[use];
    const current = chosen?.preset ?? AUTO;
    const pass = envelope.u[use] <= envelope.target[use] + 1e-9;
    return (
      <SettingsRow
        title={HOUSE_BUILD_ROWS[id].title}
        description={
          <>
            {chosen ? "" : `${ASSEMBLY_PRESETS[envelope[use].preset ?? presetsFor(use)[0]!].label}, insulated for this climate. `}
            Loses {u(envelope.u[use])} W/m²K; this climate allows {u(envelope.target[use])}.
            {pass ? "" : " Too much: add insulation."}
          </>
        }
        control={
          <SettingsSelect
            value={current}
            onChange={(v) => pickAssembly(use, v)}
            label={HOUSE_BUILD_ROWS[id].title}
            className="w-full sm:w-56"
            options={[
              { value: AUTO, label: "Hearth picks for the climate" },
              ...presetsFor(use).map((preset) => ({ value: preset, label: ASSEMBLY_PRESETS[preset].label })),
            ]}
          />
        }
      />
    );
  };

  // Sign-offs have their own way in: a settings patch never changes them.
  const dispatch = useEditorStore((s) => s.dispatch);
  const check = engineeringCheck(model);
  const engineering = model.settings?.engineering;
  const approved = approvalCheck(model);
  const approval = model.settings?.approval;
  const recordEngineer = (engineer: string | null) =>
    dispatch(
      { type: "house.recordSignOff", payload: { engineering: engineer ? { engineer } : null } },
      HOUSE_BUILD_ROWS.engineer.title,
    );
  const recordApproval = (reference: string | null) =>
    dispatch(
      { type: "house.recordSignOff", payload: { approval: reference ? { reference } : null } },
      HOUSE_BUILD_ROWS.approval.title,
    );

  const facing = FACINGS.find((f) => f.bearing === (360 - siteNorthDeg(site)) % 360)?.bearing ?? null;

  const anySite = show("lot") || show("setbacks") || show("north") || show("ground") || show("services");
  const anyBuild =
    show("walls") || show("roof") || show("floor") || show("windows") || show("engineer") || show("approval");

  return (
    <>
      {anySite && (
        <SettingsSection title="Where it stands" id="house-site">
          {show("lot") && (
            <SettingsRow
              id={settingsRowId("lot")}
              title={HOUSE_BUILD_ROWS.lot.title}
              description={
                lot
                  ? `Width along the street and depth back from it, in ${unit}. The house sits at the front setback.`
                  : `Width along the street and depth back from it, in ${unit}. Without a lot there is no site plan, and the drawings say so.`
              }
              control={
                <div className="flex items-center gap-2">
                  <CommitInput
                    key={`w${lot?.widthMm ?? ""}`}
                    value={lot ? toUnit(lot.widthMm, units) : ""}
                    placeholder="Width"
                    label="Lot width"
                    className="w-20"
                    onCommit={(v) => setLot(fromUnit(v, units), lot?.depthMm ?? fromUnit(v, units))}
                  />
                  <span className="text-muted-foreground">×</span>
                  <CommitInput
                    key={`d${lot?.depthMm ?? ""}`}
                    value={lot ? toUnit(lot.depthMm, units) : ""}
                    placeholder="Depth"
                    label="Lot depth"
                    className="w-20"
                    onCommit={(v) => setLot(lot?.widthMm ?? fromUnit(v, units), fromUnit(v, units))}
                  />
                  {lot && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => patchSite({ boundary: [] }, "Lot")}>
                      Clear
                    </Button>
                  )}
                </div>
              }
            />
          )}
          {show("setbacks") && (
            <SettingsRow
              id={settingsRowId("setbacks")}
              title={HOUSE_BUILD_ROWS.setbacks.title}
              description={`How far the house stays from the front, side and rear lot lines, in ${unit}. Check them with the local planning office.`}
              control={
                <div className="flex items-start gap-2">
                  {SETBACK_SIDES.map(({ key, label }) => (
                    <div key={key} className="flex flex-col items-center gap-1">
                      <CommitInput
                        key={`${key}${setbacks[key]}`}
                        value={toUnit(setbacks[key], units)}
                        label={`${label} setback`}
                        className="w-16"
                        onCommit={(v) => {
                          const mm = fromUnit(v, units);
                          if (mm !== null) patchSite({ setbacks: { ...site?.setbacks, [key]: mm } }, "Setbacks");
                        }}
                      />
                      <span className="text-micro text-muted-foreground">{label}</span>
                    </div>
                  ))}
                </div>
              }
            />
          )}
          {show("north") && (
            <SettingsRow
              id={settingsRowId("north")}
              title={HOUSE_BUILD_ROWS.north.title}
              description="Which way the top of the plan faces. Sun, heat gain and the north arrow on every drawing follow it."
              control={
                <SettingsSelect
                  value={facing === null ? "" : String(facing)}
                  onChange={(v) => patchSite({ northDeg: (360 - Number(v)) % 360 }, "North")}
                  label="Top of the plan faces"
                  placeholder="Top faces…"
                  className="w-full sm:w-44"
                  options={FACINGS.map((f) => ({ value: String(f.bearing), label: <>Top faces {f.label.toLowerCase()}</> }))}
                />
              }
            />
          )}
          {show("ground") && (
            <SettingsRow
              id={settingsRowId("ground")}
              title={HOUSE_BUILD_ROWS.ground.title}
              description="What the house stands on, and how. Softer ground gets wider footings; a soil report settles it."
              control={
                <div className="flex w-full flex-col gap-2 sm:w-52">
                  <SettingsSelect
                    value={siteSoil(site)}
                    onChange={(v) => patchSite({ soil: v }, "Ground")}
                    label="Soil"
                    className="w-full"
                    options={SOIL_TYPES.map((soil) => ({ value: soil, label: SOIL_LABELS[soil] }))}
                  />
                  <SettingsSelect
                    value={siteFoundation(site)}
                    onChange={(v) => patchSite({ foundation: v }, "Foundation")}
                    label="Foundation"
                    className="w-full"
                    options={FOUNDATION_TYPES.map((type) => ({ value: type, label: FOUNDATION_LABELS[type] }))}
                  />
                </div>
              }
            />
          )}
          {show("services") && (
            <SettingsRow
              id={settingsRowId("services")}
              title={HOUSE_BUILD_ROWS.services.title}
              description="Where water comes from and where waste goes."
              control={
                <div className="flex w-full flex-col gap-2 sm:w-52">
                  <SettingsSelect
                    value={site?.water ?? ""}
                    onChange={(v) => patchSite({ water: v }, "Water")}
                    label="Water"
                    placeholder="Water from…"
                    className="w-full"
                    options={WATER_SOURCES.map((w) => ({ value: w, label: WATER_LABELS[w] }))}
                  />
                  <SettingsSelect
                    value={site?.waste ?? ""}
                    onChange={(v) => patchSite({ waste: v }, "Waste")}
                    label="Waste"
                    placeholder="Waste to…"
                    className="w-full"
                    options={WASTE_OUTLETS.map((w) => ({ value: w, label: WASTE_LABELS[w] }))}
                  />
                </div>
              }
            />
          )}
        </SettingsSection>
      )}
      {anyBuild && (
        <SettingsSection title="How it's built" id="house-build">
          {show("walls") && assemblyRow("walls", "wall")}
          {show("roof") && assemblyRow("roof", "roof")}
          {show("floor") && assemblyRow("floor", "floor")}
          {show("windows") && (
            <SettingsRow
              title={HOUSE_BUILD_ROWS.windows.title}
              description={`Lose ${u(envelope.u.window)} W/m²K; this climate allows ${u(envelope.target.window)}.`}
              control={
                <SettingsSelect<GlazingType | typeof AUTO>
                  value={model.settings?.envelope?.glazing ?? AUTO}
                  onChange={(v) => updateHouse({ envelope: { glazing: v === AUTO ? undefined : v } }, "Windows")}
                  label="Windows"
                  className="w-full sm:w-56"
                  options={[
                    { value: AUTO, label: "Hearth picks for the climate" },
                    ...GLAZING_TYPES.map((g) => ({ value: g, label: GLAZING_LABELS[g] })),
                  ]}
                />
              }
            />
          )}
          {show("engineer") && (
            <SettingsRow
              id={settingsRowId("engineer")}
              title={HOUSE_BUILD_ROWS.engineer.title}
              description={
                check === "confirmed"
                  ? `Reviewed by ${engineering?.engineer} (structural engineer)${engineering?.confirmedOn ? `, ${engineering.confirmedOn}` : ""}. The drawings still say not for construction. Changing the walls, floors, roof, build-ups, climate or ground asks for a new check.`
                  : check === "outdated"
                    ? "The structure changed after the engineer's check. Once they have confirmed the new version, record it again."
                    : "Hearth sizes the beams, joists and footings by rule of thumb. Once a structural engineer has confirmed them, type their name and record it. Hearth adds today's date."
              }
              control={
                <SignOffControl
                  key={`${check}${engineering?.confirmedOn ?? ""}`}
                  state={check}
                  recorded={engineering?.engineer}
                  placeholder="Engineer's name"
                  action="Record the check"
                  label="Name of the structural engineer who checked it"
                  onRecord={recordEngineer}
                  onClear={() => recordEngineer(null)}
                />
              }
            />
          )}
          {show("approval") && (
            <SettingsRow
              id={settingsRowId("approval")}
              title={HOUSE_BUILD_ROWS.approval.title}
              description={
                approved === "confirmed"
                  ? `Reviewed by the building office (approval ${approval?.reference})${approval?.approvedOn ? `, ${approval.approvedOn}` : ""}. The drawings show the review and still say not for construction. Changing the house asks for approval again.`
                  : approved === "outdated"
                    ? "The house changed after it was approved. Send the changed drawings to the building office and record the new approval."
                    : "The local building office approves the drawings before anyone builds. Send it the drawings Hearth makes; once it approves, type the approval number here."
              }
              control={
                <SignOffControl
                  key={`${approved}${approval?.approvedOn ?? ""}`}
                  state={approved}
                  recorded={approval?.reference}
                  placeholder="Approval number"
                  action="Record approval"
                  label="Approval number from the building office"
                  onRecord={recordApproval}
                  onClear={() => recordApproval(null)}
                />
              }
            />
          )}
        </SettingsSection>
      )}
    </>
  );
}
