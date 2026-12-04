"use client";

import {
  Archive,
  Bot,
  House,
  Keyboard,
  Search,
  Settings2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { cn } from "@/lib/cn";
import { HEARTH_VERSION } from "@/lib/version";
import { checkForAppUpdate, describeAppUpdate, installAppUpdate, useAppUpdate } from "@/editor/experience/app-update";
import type { HearthAccountSettings } from "@/desktop/bridge";
import {
  BUILDING_CODE_LABELS,
  BUILDING_CODES,
  CLIMATE_LABELS,
  CLIMATE_PRESETS,
  COUNTRIES,
  DISPLAY_UNIT_LABELS,
  DISPLAY_UNITS,
  houseBuildingCode,
  houseClimate,
  houseCurrency,
  houseUnits,
  settingsForLocation,
  US_STATES,
  type HouseSettings,
} from "@/core/model/settings";
import { DEFAULT_AI_SETTINGS, saveAiSettings, useAiSettings } from "@/editor/ai/settings";
import { useOptionalAgentChrome } from "@/editor/chat/AgentSession";
import { ModelPicker } from "@/editor/chat/composer/ModelPicker";
import { coerceEffort, DEFAULT_REASONING_EFFORTS, EFFORT_LABELS, effortsForPicker, modelById, visibleEfforts } from "@/editor/chat/composer/model-picker";
import { fetchAccountSettings, saveAccountSettings } from "@/editor/experience/account";
import { backUpAllHouses } from "@/editor/experience/backup";
import { startProviderLogin } from "@/editor/experience/codex";
import { isStudioProviderId } from "@/editor/panels/account-copy";
import { offeredProviders } from "@/agent/providers";
import { useExperienceStore } from "@/editor/experience/store";
import { useActions } from "@/shell/LayoutProvider";
import type { ActionId, Actions } from "@/shell/actions";
import { shell } from "@hearth/words";
import { useWords } from "@/words/use-words";
import { isMacPlatform, shortcutsByGroup } from "@/editor/shell/keybindings";
import { useEditorStore } from "@/editor/store";
import { PRICED_CURRENCIES } from "@/systems/build-sheet/aggregate";
import { systemsSorted } from "@/systems/registry";
import { BrightnessSettingsControl, DaylightSettingsControl, PictureSettingsControl } from "@/explore/ui/WalkthroughSettings";
import { CommitInput, SettingsRow, SettingsSection, SettingsSelect, SettingsToggle, settingsRowId } from "./setting-ui";
import { HouseBuildSettings, HOUSE_BUILD_ROWS } from "./HouseBuildSettings";

export type StudioSettingsSection = "general" | "house" | "partners" | "shortcuts" | "houses";

const SECTIONS: Array<{ id: StudioSettingsSection; readonly label: string; icon: typeof Search }> = [
  { id: "general", get label() { return shell.t("settings.section.general"); }, icon: Settings2 },
  { id: "house", get label() { return shell.t("settings.section.house"); }, icon: House },
  { id: "partners", get label() { return shell.t("settings.section.partners"); }, icon: Bot },
  { id: "shortcuts", get label() { return shell.t("settings.section.shortcuts"); }, icon: Keyboard },
  { id: "houses", get label() { return shell.t("settings.section.houses"); }, icon: Archive },
];

/**
 * Every searchable row, once. Search reads titles and terms from here, and
 * rows take their titles from here, so the two cannot drift apart.
 */
const ROWS = {
  experience: { section: "general", get title() { return shell.t("settings.row.experience"); }, terms: "simple architect mode plan 3d split beginner" },
  look: { section: "general", get title() { return shell.t("settings.row.look"); }, terms: "appearance theme light dark system colour color night" },
  daylight: { section: "general", get title() { return shell.t("settings.row.daylight"); }, terms: "sun time morning evening night walkthrough explore light" },
  walkthroughPicture: { section: "general", get title() { return shell.t("settings.row.walkthroughPicture"); }, terms: "quality smooth beautiful explore walk" },
  walkthroughBrightness: { section: "general", get title() { return shell.t("settings.row.walkthroughBrightness"); }, terms: "exposure light dark explore brightness" },
  location: { section: "house", get title() { return shell.t("settings.row.location"); }, terms: "where country region state city site place address" },
  climate: { section: "house", get title() { return shell.t("settings.row.climate"); }, terms: "weather heating cooling cold hot humid dry" },
  units: { section: "house", get title() { return shell.t("settings.row.units"); }, terms: "units metric imperial metres feet inches" },
  money: { section: "house", get title() { return shell.t("settings.row.money"); }, terms: "currency cost price budget dollars euros" },
  rules: { section: "house", get title() { return shell.t("settings.row.rules"); }, terms: "code regulations irc eurocode nbc ncc law permit" },
  whoDesigns: { section: "partners", get title() { return shell.t("settings.row.whoDesigns"); }, terms: "design partner provider claude chatgpt grok build cursor" },
  chatgpt: { section: "partners", get title() { return shell.t("settings.row.chatgpt"); }, terms: "account sign in separate shared" },
  signIn: { section: "partners", get title() { return shell.t("settings.row.signIn"); }, terms: "connect login account" },
  model: { section: "partners", get title() { return shell.t("settings.row.model"); }, terms: "model new chats default ai" },
  care: { section: "partners", get title() { return shell.t("settings.row.care"); }, terms: "effort careful thorough quick balanced thinking" },
  topCare: { section: "partners", get title() { return shell.t("settings.row.topCare"); }, terms: "effort maximum max highest xhigh ultra thinking reasoning careful" },
  practice: { section: "partners", get title() { return shell.t("settings.row.practice"); }, terms: "rehearsal try safe demo" },
  shortcuts: { section: "shortcuts", get title() { return shell.t("settings.row.shortcuts"); }, terms: "keys keyboard hotkeys" },
  backup: { section: "houses", get title() { return shell.t("settings.row.backup"); }, terms: "backup save library export copy" },
  restore: { section: "houses", get title() { return shell.t("settings.row.restore"); }, terms: "restore import backup open library" },
  version: { section: "houses", get title() { return shell.t("settings.row.version"); }, terms: "about build release update upgrade new" },
  reset: { section: "houses", get title() { return shell.t("settings.row.reset"); }, terms: "reset defaults simple system" },
  ...HOUSE_BUILD_ROWS,
} as const satisfies Record<string, { section: StudioSettingsSection; readonly title: string; terms: string }>;

type RowId = keyof typeof ROWS;

/** Rows a layout shows only when it offers their action: which model, how carefully it thinks, and how the house is built and approved are never a stranger's to choose. */
const ROW_ACTIONS: Partial<Record<RowId, ActionId>> = {
  experience: "settings.layout",
  backup: "settings.backup",
  restore: "settings.backup",
  model: "settings.model",
  care: "settings.care",
  topCare: "settings.top-care",
  practice: "settings.practice",
  climate: "settings.building",
  rules: "settings.building",
  ...Object.fromEntries(Object.keys(HOUSE_BUILD_ROWS).map((id) => [id, "settings.building"])),
};
/** A row the dialog can open on, e.g. from plan check. */
export type StudioSettingsRow = RowId;

/** Whether a layout's settings show this row. */
export function settingsRowOffered(id: RowId, actions: Actions): boolean {
  const action = ROW_ACTIONS[id];
  return !action || actions.has(action);
}

function rowMatches(id: RowId, q: string): boolean {
  const row = ROWS[id];
  return `${row.title} ${row.terms}`.toLowerCase().includes(q);
}

/**
 * Closing settings over the walkthrough goes back to walking: the keys belong to the walk again,
 * not to the button that opened settings (or to nothing, when that button sits in a folded sidebar).
 */
function returnToWalkthrough(event: Event) {
  const walk = document.querySelector<HTMLElement>('[data-hearth-explore-pane="shown"]:not([inert]) [data-hearth-explore-root]');
  if (!walk) return;
  event.preventDefault();
  walk.focus({ preventScroll: true });
}

function Shortcut({ keys }: { keys: string[] }) {
  const mac = isMacPlatform();
  const label = (key: string) => {
    if (key === "mod") return mac ? "⌘" : "Ctrl";
    if (key === "Alt") return mac ? "⌥" : "Alt";
    if (key === "Shift") return mac ? "⇧" : "Shift";
    return key;
  };
  return (
    <KbdGroup>
      {keys.map((key) => (
        <Kbd key={key}>{label(key)}</Kbd>
      ))}
    </KbdGroup>
  );
}

/** Free text that saves when the person is done, not on every keystroke. */
export function StudioSettings({
  open,
  onOpenChange,
  initialSection,
  focusRow,
  onBringInHouses,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialSection?: StudioSettingsSection;
  /** Opens on this row's page, scrolls to it and puts the cursor on its first control. */
  focusRow?: StudioSettingsRow;
  /** Opens the house import flow. The caller owns its dialogs. */
  onBringInHouses?: () => void;
}) {
  const [section, setSection] = useState<StudioSettingsSection>(
    initialSection ?? (focusRow ? ROWS[focusRow].section : "general"),
  );
  const [query, setQuery] = useState("");

  const actions = useActions();
  const w = useWords();
  const mode = useExperienceStore((s) => s.mode);
  const setMode = useExperienceStore((s) => s.setMode);
  const theme = useExperienceStore((s) => s.theme);
  const setTheme = useExperienceStore((s) => s.setTheme);
  const codex = useExperienceStore((s) => s.codex);

  const houseSettings = useEditorStore((s) => s.model.settings);
  const houseName = useEditorStore((s) => s.model.name);
  const dispatch = useEditorStore((s) => s.dispatch);

  const chrome = useOptionalAgentChrome();
  const models = chrome?.agent.models ?? [];
  const providers = chrome?.agent.providers ?? [];

  const ai = useAiSettings();
  const [account, setAccount] = useState<HearthAccountSettings | null>(null);
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [backupNote, setBackupNote] = useState<string | null>(null);
  const appUpdate = useAppUpdate();

  useEffect(() => {
    if (!open) return;
    void fetchAccountSettings().then(setAccount).catch(() => setAccount(null));
  }, [open]);

  useEffect(() => {
    if (!open || !focusRow) return;
    // After the dialog has placed its own focus.
    const frame = requestAnimationFrame(() => {
      const row = document.getElementById(settingsRowId(focusRow));
      if (!row) return;
      row.scrollIntoView?.({ block: "center" });
      row.dataset.focused = "true";
      row.querySelector<HTMLElement>("button, input")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, focusRow]);

  const climate = houseClimate(houseSettings);
  const units = houseUnits(houseSettings);
  const currency = houseCurrency(houseSettings);
  const buildingCode = houseBuildingCode(houseSettings);
  const country = houseSettings?.location?.country?.toUpperCase() ?? "";
  const region = houseSettings?.location?.region ?? "";

  const currencies = useMemo(
    () => (PRICED_CURRENCIES.includes(currency) ? PRICED_CURRENCIES : [currency, ...PRICED_CURRENCIES]),
    [currency],
  );
  const countries = useMemo(() => [...COUNTRIES].sort((a, b) => a.name.localeCompare(b.name)), []);

  const updateHouse = (settings: HouseSettings, label: string) =>
    dispatch({ type: "house.updateSettings", payload: { settings } }, label);

  const pickCountry = (code: string) => {
    // A new country resets the region; state names do not travel.
    updateHouse(settingsForLocation({ country: code }), w.t("shell:settings.row.location"));
  };

  const pickRegion = (next: string) => {
    if (!country) return;
    const implied = settingsForLocation({ country, region: next });
    // Only the region and, where we know it, its climate. Other choices stay.
    updateHouse(
      { location: implied.location, ...(country === "US" && implied.climate ? { climate: implied.climate } : {}) },
      w.t("shell:settings.row.location"),
    );
  };

  const patchAi = (patch: Partial<typeof ai>) => saveAiSettings({ ...ai, ...patch });

  const pickModel = (id: string) => {
    patchAi({ model: id, effort: coerceEffort(modelById(models, id), ai.effort) });
  };

  const effortChoices = visibleEfforts(
    models.length
      ? effortsForPicker(models, ai.model, ai.effort)
      : [...new Set([...DEFAULT_REASONING_EFFORTS, ai.effort])],
    ai.effort,
    ai.topEffort,
  );

  const restoreDefaults = () => {
    setTheme("system");
    setMode("beginner");
    saveAiSettings({ ...DEFAULT_AI_SETTINGS });
  };

  const applyAccount = async (next: { mode?: "machine" | "hearth"; provider?: string }) => {
    setAccountBusy(true);
    setAccountError(null);
    try {
      setAccount(await saveAccountSettings(next));
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : w.t("shell:settings.error.choice"));
    } finally {
      setAccountBusy(false);
    }
  };

  const connectPartner = async (providerId: string) => {
    setAccountBusy(true);
    setAccountError(null);
    if (!isStudioProviderId(providerId)) {
      setAccountBusy(false);
      setAccountError(w.t("shell:settings.error.provider"));
      return;
    }
    const result = await startProviderLogin(providerId);
    setAccountBusy(false);
    if (!result.authenticated) {
      setAccountError(result.message ?? w.t("shell:settings.error.signIn"));
    }
    setAccount(await fetchAccountSettings().catch(() => null));
  };

  const backupHouses = async () => {
    try {
      const note = await backUpAllHouses();
      if (note) setBackupNote(note);
    } catch (err) {
      setBackupNote(err instanceof Error ? err.message : w.t("shell:settings.error.backUp"));
    }
  };

  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const offered = (id: RowId) => settingsRowOffered(id, actions);
  const show = (id: RowId) => offered(id) && (!searching || rowMatches(id, q));

  // Individual shortcuts are searchable too, unless the search names the whole page.
  const allShortcuts = !searching || rowMatches("shortcuts", q);
  const shortcutHit = (text: string) => allShortcuts || text.toLowerCase().includes(q);
  const shortcutGroups = {
    keys: shortcutsByGroup(actions)
      .map(({ group, items }) => ({ group, items: items.filter((item) => shortcutHit(`${item.title} ${item.description}`)) }))
      .filter(({ items }) => items.length > 0),
    drawing: !actions.has("tool.keys") ? [] : systemsSorted().filter(
      (system) =>
        system.tools.some((tool) => tool.shortcut) &&
        shortcutHit(`${system.label} ${system.tools.map((tool) => tool.label).join(" ")}`),
    ),
  };

  const sectionHits = new Set<StudioSettingsSection>(
    (Object.keys(ROWS) as RowId[]).filter((id) => offered(id) && rowMatches(id, q)).map((id) => ROWS[id].section),
  );
  if (shortcutGroups.keys.length || shortcutGroups.drawing.length) sectionHits.add("shortcuts");
  const visibleSections = searching ? SECTIONS.filter((s) => sectionHits.has(s.id)) : SECTIONS;

  // While searching, land on the first section with a match.
  const active =
    searching && !visibleSections.some((s) => s.id === section) ? visibleSections[0]?.id : section;

  const partners = account?.partners?.length
    ? account.partners
    : [
        { id: "claude", label: w.t("shell:settings.partner.claude"), installed: false, authenticated: false, canDesign: true },
        { id: "codex", label: w.t("shell:settings.partner.chatgpt"), installed: false, authenticated: false, canDesign: true },
        { id: "grok", label: w.t("shell:settings.partner.grok"), installed: false, authenticated: false, canDesign: true },
      ];
  const waitingPartner = partners.find((partner) => partner.installed && !partner.authenticated);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="xl" className="flex h-[82dvh] flex-col gap-0 overflow-hidden p-0"
        aria-label={w.t("shell:settings.title")}
        showCloseButton={false}
        onCloseAutoFocus={returnToWalkthrough}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{w.t("shell:settings.title")}</DialogTitle>
          <DialogDescription>{w.t("shell:settings.description")}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {/* Sections: a column beside the page, or a row above it on a phone */}
          <aside className="flex w-full shrink-0 flex-col border-b border-border/60 bg-sidebar text-sidebar-foreground sm:w-60 sm:border-r sm:border-b-0">
            <div className="p-2">
              <div className="flex h-8 items-center gap-2 rounded-md px-2 text-sm text-muted-foreground">
                <Search className="size-4 shrink-0" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={w.t("shell:settings.search")}
                  aria-label={w.t("shell:settings.searchName")}
                  className="min-w-0 flex-1 bg-transparent text-sm text-sidebar-foreground outline-none placeholder:text-muted-foreground"
                />
                {searching ? (
                  <Button type="button" variant="quiet" size="icon-xs" label={w.t("shell:settings.clearSearch")} familiar onClick={() => setQuery("")}>
                    <X />
                  </Button>
                ) : (
                  <Kbd className="h-4 px-1.5 text-micro max-sm:hidden">/</Kbd>
                )}
              </div>
            </div>
            <nav className="hearth-overlay-scroll flex min-h-0 flex-1 gap-1 overflow-x-auto px-2 pb-2 sm:block sm:overflow-x-visible sm:overflow-y-auto" aria-label={w.t("shell:settings.sections")}>
              {visibleSections.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-muted-foreground">{w.t("shell:settings.noneFound")}</p>
              ) : (
                visibleSections.map((item) => {
                  const Icon = item.icon;
                  const current = active === item.id;
                  return (
                    <Button
                      key={item.id}
                      type="button"
                      variant="ghost"
                      onClick={() => setSection(item.id)}
                      aria-current={current ? "page" : undefined}
                      className={cn(
                        "shrink-0 justify-start font-normal sm:w-full",
                        current
                          ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                          : "text-muted-foreground hover:text-sidebar-foreground",
                      )}
                    >
                      <Icon className="size-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </Button>
                  );
                })
              )}
            </nav>
            <div className="border-t border-sidebar-border px-3 py-2 text-micro text-muted-foreground max-sm:hidden">
              {houseName}
            </div>
          </aside>

          {/* Main */}
          <div className="flex min-w-0 flex-1 flex-col bg-background text-foreground">
            <div className="flex items-center gap-2 border-b border-border/60 px-5 py-3">
              <p className="text-sm text-muted-foreground">
                {w.t("shell:settings.title")} <span className="mx-1">/</span>{" "}
                <span className="font-medium text-foreground">
                  {SECTIONS.find((s) => s.id === active)?.label ?? w.t("shell:settings.search")}
                </span>
              </p>
              <DialogClose asChild>
                <Button variant="quiet" size="sm" className="ml-auto gap-1">
                  <X className="size-3.5" />
                  {w.t("shell:settings.close")}
                </Button>
              </DialogClose>
            </div>
            <div className="hearth-overlay-scroll min-h-0 flex-1 overflow-y-auto" data-settings-page-scroll>
              <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-5 py-6">
                {active === "general" && (
                  <>
                  <SettingsSection title={w.t("shell:settings.device")} id="general-device">
                    {show("experience") && (
                      <SettingsRow
                        title={ROWS.experience.title}
                        description={w.t("shell:settings.experience")}
                        control={
                          <SettingsSelect<typeof mode>
                            value={mode}
                            onChange={setMode}
                            label={w.t("shell:settings.row.experience")}
                            className="w-full sm:w-40"
                            options={[
                              { value: "beginner", label: w.t("shell:mode.simple") },
                              { value: "architect", label: w.t("shell:mode.architect") },
                            ]}
                          />
                        }
                      />
                    )}
                    {show("look") && (
                      <SettingsRow
                        title={ROWS.look.title}
                        description={w.t("shell:settings.look")}
                        control={
                          <SettingsSelect<typeof theme>
                            value={theme}
                            onChange={setTheme}
                            label={w.t("shell:settings.row.look")}
                            className="w-full sm:w-40"
                            options={[
                              { value: "system", label: w.t("shell:settings.theme.system") },
                              { value: "light", label: w.t("shell:settings.theme.light") },
                              { value: "dark", label: w.t("shell:settings.theme.dark") },
                            ]}
                          />
                        }
                      />
                    )}
                  </SettingsSection>
                  {show("daylight") || show("walkthroughPicture") || show("walkthroughBrightness") ? (
                    <SettingsSection title={w.t("shell:settings.walkthrough")} id="general-walkthrough">
                      {show("daylight") && (
                        <SettingsRow
                          title={ROWS.daylight.title}
                          description={w.t("shell:settings.daylight")}
                          control={<DaylightSettingsControl />}
                        />
                      )}
                      {show("walkthroughPicture") && (
                        <SettingsRow
                          title={ROWS.walkthroughPicture.title}
                          description={w.t("shell:settings.picture")}
                          control={<PictureSettingsControl />}
                        />
                      )}
                      {show("walkthroughBrightness") && (
                        <SettingsRow
                          title={ROWS.walkthroughBrightness.title}
                          description={w.t("shell:settings.brightness")}
                          control={<BrightnessSettingsControl />}
                        />
                      )}
                    </SettingsSection>
                  ) : null}
                  </>
                )}

                {active === "house" && (
                  <>
                    <SettingsSection title={houseName} id="house-current">
                      {show("location") && (
                        <SettingsRow
                          id={settingsRowId("location")}
                          title={ROWS.location.title}
                          description={w.t("shell:settings.location")}
                          control={
                            <div className="flex w-full flex-col gap-2 sm:w-52">
                              <SettingsSelect
                                value={country}
                                onChange={pickCountry}
                                label={w.t("shell:settings.country")}
                                placeholder={w.t("shell:settings.chooseCountry")}
                                className="w-full"
                                options={countries.map((c) => ({ value: c.code, label: c.name }))}
                              />
                              {country === "US" ? (
                                <SettingsSelect
                                  value={US_STATES.find((s) => s.code === region || s.name === region)?.code ?? ""}
                                  onChange={pickRegion}
                                  label={w.t("shell:settings.state")}
                                  placeholder={w.t("shell:settings.chooseState")}
                                  className="w-full"
                                  options={US_STATES.map((s) => ({ value: s.code, label: s.name }))}
                                />
                              ) : country ? (
                                <CommitInput
                                  key={region}
                                  value={region}
                                  onCommit={pickRegion}
                                  placeholder={w.t("shell:settings.region")}
                                  label={w.t("shell:settings.region")}
                                  className="w-full"
                                />
                              ) : null}
                            </div>
                          }
                        />
                      )}
                      {show("climate") && (
                        <SettingsRow
                          title={ROWS.climate.title}
                          description={w.t("shell:settings.climate")}
                          control={
                            <SettingsSelect
                              value={climate}
                              onChange={(v) => updateHouse({ climate: v }, w.t("shell:settings.row.climate"))}
                              label={w.t("shell:settings.row.climate")}
                              className="w-full sm:w-44"
                              options={CLIMATE_PRESETS.map((c) => ({ value: c, label: CLIMATE_LABELS[c] }))}
                            />
                          }
                        />
                      )}
                      {show("units") && (
                        <SettingsRow
                          title={ROWS.units.title}
                          description={w.t("shell:settings.units")}
                          control={
                            <SettingsSelect
                              value={units}
                              onChange={(v) => updateHouse({ units: v }, w.t("shell:settings.row.units"))}
                              label={w.t("shell:settings.row.units")}
                              className="w-full sm:w-44"
                              options={DISPLAY_UNITS.map((u) => ({ value: u, label: DISPLAY_UNIT_LABELS[u] }))}
                            />
                          }
                        />
                      )}
                      {show("money") && (
                        <SettingsRow
                          title={ROWS.money.title}
                          description={w.t("shell:settings.money")}
                          control={
                            <SettingsSelect
                              value={currency}
                              onChange={(v) => updateHouse({ currency: v }, w.t("shell:settings.row.money"))}
                              label={w.t("shell:settings.row.money")}
                              className="w-full sm:w-28"
                              options={currencies.map((code) => ({ value: code, label: code }))}
                            />
                          }
                        />
                      )}
                      {show("rules") && (
                        <SettingsRow
                          title={ROWS.rules.title}
                          description={w.t("shell:settings.rules")}
                          control={
                            <SettingsSelect
                              value={buildingCode ?? ""}
                              onChange={(v) => updateHouse({ buildingCode: v }, w.t("shell:settings.row.rules"))}
                              label={w.t("shell:settings.row.rules")}
                              placeholder={w.t("shell:settings.locationFirst")}
                              className="w-full sm:w-52"
                              options={BUILDING_CODES.map((code) => ({ value: code, label: BUILDING_CODE_LABELS[code] }))}
                            />
                          }
                        />
                      )}
                    </SettingsSection>
                    <HouseBuildSettings show={show} units={units} updateHouse={updateHouse} />
                  </>
                )}

                {active === "partners" && (
                  <>
                    <SettingsSection title={w.t("shell:settings.partner.title")} id="partners-design">
                      {show("whoDesigns") && (
                        <SettingsRow
                          title={ROWS.whoDesigns.title}
                          description={
                            codex?.partnerLabel
                              ? w.t("shell:settings.partner.hears", { partner: codex.partnerLabel })
                              : account?.hosted ? w.t("shell:settings.partner.hosted") : w.t("shell:settings.partner.picks")
                          }
                          control={
                            <SettingsSelect
                              value={account?.provider ?? "auto"}
                              onChange={(v) => void applyAccount({ provider: v })}
                              disabled={accountBusy || account?.hosted}
                              label={w.t("shell:settings.row.whoDesigns")}
                              className="w-full sm:w-48"
                              options={[
                                { value: "auto", label: w.t("shell:settings.partner.auto") },
                                ...offeredProviders(partners, account?.provider).map((partner) => ({
                                  value: partner.id,
                                  label: (
                                    <>
                                      {partner.label}
                                      {!partner.installed ? w.t("shell:settings.partner.notSeen") : ""}
                                    </>
                                  ),
                                  disabled: !partner.installed,
                                })),
                              ]}
                            />
                          }
                        />
                      )}
                      {!account?.hosted && show("chatgpt") && partners.some((partner) => partner.id === "codex" && partner.installed) && (
                        <SettingsRow
                          title={ROWS.chatgpt.title}
                          description={w.t("shell:settings.chatgpt")}
                          control={
                            <SettingsSelect<"machine" | "hearth">
                              value={account?.mode ?? "machine"}
                              onChange={(v) => void applyAccount({ mode: v })}
                              disabled={accountBusy}
                              label={w.t("shell:settings.partner.chatgpt")}
                              className="w-full sm:w-48"
                              options={[
                                { value: "machine", label: w.t("shell:settings.chatgptShared") },
                                { value: "hearth", label: w.t("shell:settings.chatgptSeparate") },
                              ]}
                            />
                          }
                        />
                      )}
                      {waitingPartner && show("signIn") ? (
                        <SettingsRow
                          title={ROWS.signIn.title}
                          description={w.t("shell:settings.signIn", { partner: waitingPartner.label })}
                          control={
                            <Button size="sm" variant="outline" disabled={accountBusy} onClick={() => void connectPartner(waitingPartner.id)}>
                              {accountBusy ? w.t("shell:settings.opening") : w.t("shell:settings.connect", { partner: waitingPartner.label })}
                            </Button>
                          }
                        />
                      ) : null}
                      {accountError ? <p className="px-3 pb-3 text-xs text-destructive sm:px-4">{accountError}</p> : null}
                    </SettingsSection>
                    {show("model") || show("care") || show("topCare") || show("practice") ? (
                      <SettingsSection title={w.t("shell:settings.newChats")} id="partners-new">
                        {show("model") && (
                          <SettingsRow
                            title={ROWS.model.title}
                            description={w.t("shell:settings.model")}
                            control={
                              chrome ? (
                                <ModelPicker
                                  models={models}
                                  providers={providers}
                                  value={ai.model}
                                  onChange={pickModel}
                                  onRefreshProvider={chrome.agent.refreshProvider}
                                  onConnectProvider={(provider) => chrome.agent.login("chatgpt", provider)}
                                />
                              ) : (
                                <span className="text-sm text-muted-foreground">{ai.model}</span>
                              )
                            }
                          />
                        )}
                        {show("care") && (
                          <SettingsRow
                            title={ROWS.care.title}
                            description={w.t("shell:settings.care")}
                            control={
                              <SettingsSelect
                                value={ai.effort}
                                onChange={(v) => patchAi({ effort: v })}
                                label={w.t("shell:settings.row.care")}
                                className="w-full sm:w-40"
                                options={effortChoices.map((effort) => ({ value: effort, label: EFFORT_LABELS[effort] ?? effort }))}
                              />
                            }
                          />
                        )}
                        {show("topCare") && (
                          <SettingsRow
                            title={ROWS.topCare.title}
                            description={w.t("shell:settings.topCare")}
                            control={
                              <SettingsToggle checked={ai.topEffort} onCheckedChange={(checked) => patchAi({ topEffort: checked })} label={w.t("shell:settings.row.topCare")} />
                            }
                          />
                        )}
                        {show("practice") && (
                          <SettingsRow
                            title={ROWS.practice.title}
                            description={w.t("shell:settings.practice")}
                            control={
                              <SettingsToggle checked={ai.rehearsal} onCheckedChange={(checked) => patchAi({ rehearsal: checked })} label={w.t("shell:settings.row.practice")} />
                            }
                          />
                        )}
                      </SettingsSection>
                    ) : null}
                  </>
                )}

                {active === "shortcuts" && (
                  <>
                    {shortcutGroups.keys.map(({ group, items }) => (
                      <SettingsSection key={group} title={group} id={`shortcuts-${group}`}>
                        {items.map((item) => (
                          <SettingsRow
                            key={item.title}
                            title={item.title}
                            description={item.description}
                            control={<Shortcut keys={item.keys} />}
                          />
                        ))}
                      </SettingsSection>
                    ))}
                    {shortcutGroups.drawing.length ? (
                      <SettingsSection title={w.t("shell:settings.drawing")} id="shortcuts-drawing">
                        {shortcutGroups.drawing.map((system) => (
                          <SettingsRow
                            key={system.id}
                            title={system.label}
                            description={w.t("shell:settings.drawingDetail")}
                            control={
                              <div className="flex flex-wrap justify-end gap-x-3 gap-y-1.5">
                                {system.tools
                                  .filter((tool) => tool.shortcut)
                                  .map((tool) => (
                                    <span key={tool.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                      {tool.label}
                                      <Kbd>{tool.shortcut}</Kbd>
                                    </span>
                                  ))}
                              </div>
                            }
                          />
                        ))}
                      </SettingsSection>
                    ) : null}
                  </>
                )}

                {active === "houses" && (
                  <>
                    <SettingsSection title={w.t("shell:settings.houses")} id="houses-library">
                      {show("backup") && (
                        <SettingsRow
                          title={ROWS.backup.title}
                          description={w.t("shell:settings.backup")}
                          control={
                            <Button size="sm" variant="outline" onClick={() => void backupHouses()}>
                              {w.t("shell:settings.backUpNow")}
                            </Button>
                          }
                        />
                      )}
                      {show("restore") && onBringInHouses ? (
                        <SettingsRow
                          title={ROWS.restore.title}
                          description={w.t("shell:settings.restore")}
                          control={
                            <Button size="sm" variant="outline" onClick={onBringInHouses}>
                              {w.t("shell:settings.chooseBackup")}
                            </Button>
                          }
                        />
                      ) : null}
                      {backupNote ? <p className="px-3 pb-3 text-xs text-muted-foreground sm:px-4">{backupNote}</p> : null}
                    </SettingsSection>
                    <SettingsSection title={w.t("shell:settings.about")} id="houses-about">
                      {show("version") && (
                        <SettingsRow
                          title={ROWS.version.title}
                          description={describeAppUpdate(appUpdate)}
                          control={
                            <>
                              <span className="font-mono text-xs text-muted-foreground">{HEARTH_VERSION}</span>
                              {appUpdate.status === "ready" ? (
                                <Button size="sm" onClick={() => void installAppUpdate()}>
                                  {w.t("shell:settings.restartToUpdate")}
                                </Button>
                              ) : appUpdate.status !== "unavailable" ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={appUpdate.status === "checking" || appUpdate.status === "downloading"}
                                  onClick={() => void checkForAppUpdate()}
                                >
                                  {w.t("shell:settings.checkUpdates")}
                                </Button>
                              ) : null}
                            </>
                          }
                        />
                      )}
                      {show("reset") && (
                        <SettingsRow
                          title={ROWS.reset.title}
                          description={w.t("shell:settings.reset")}
                          control={
                            <Button size="sm" variant="outline" onClick={restoreDefaults}>
                              {w.t("shell:settings.restoreButton")}
                            </Button>
                          }
                        />
                      )}
                    </SettingsSection>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
