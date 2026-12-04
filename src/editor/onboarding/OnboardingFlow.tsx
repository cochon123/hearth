"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChoiceGroup } from "@/components/ui/choice-card";
import { Panel, PanelTitle } from "@/components/ui/panel";
import { Input } from "@/components/ui/input";
import { DaemonPairing } from "@/editor/ai/DaemonPairing";
import { HearthLogo } from "@/editor/experience/HearthLogo";
import { fetchAccountSettings } from "@/editor/experience/account";
import { describeCodex, startProviderLogin } from "@/editor/experience/codex";
import type { HearthAccountSettings } from "@/desktop/bridge";
import { offeredProviders, type StudioProviderId } from "@/agent/providers";
import { usePlatform } from "@/platform";
import { applyPreparedProject, prepareNewProject } from "@/editor/experience/project";
import { useExperienceStore } from "@/editor/experience/store";
import { DesktopDragStrip } from "@/editor/shell/WindowControls";
import { layoutFor } from "@/shell/layouts";
import { useActions } from "@/shell/LayoutProvider";
import { cn } from "@/lib/cn";
import { ArchitectPicture, SamplePicture, ScratchPicture, SimplePicture } from "./pictures";
import {
  onboardingSteps,
  projectNameError,
  sanitizeProjectName,
  DEFAULT_EXPERIENCE_MODE,
  type OnboardingStep,
} from "./rules";
import type { ExperienceMode } from "@/editor/experience/types";
import { shell } from "@hearth/words";
import { useWords } from "@/words/use-words";

export function OnboardingFlow() {
  const hasSavedWork = useExperienceStore((s) => s.hasSavedWork);
  const setMode = useExperienceStore((s) => s.setMode);
  const setChatRevealed = useExperienceStore((s) => s.setChatRevealed);
  const completeOnboarding = useExperienceStore((s) => s.completeOnboarding);
  const refreshCodex = useExperienceStore((s) => s.refreshCodex);

  const { houses, ai, window: { chrome } } = usePlatform();
  const chooseLayout = useActions().has("start.choose-layout");
  const steps = onboardingSteps({ hasSavedWork, aiSupplied: ai.supplied, chooseLayout });
  const [step, setStep] = useState<OnboardingStep>("experience");
  const visibleStep = steps.includes(step) ? step : steps.includes("project") ? "project" : (steps[0] ?? "experience");
  const [mode, setLocalMode] = useState<ExperienceMode>(DEFAULT_EXPERIENCE_MODE);
  const [name, setName] = useState(() => shell.t("onboarding.defaultName"));
  const [kind, setKind] = useState<"scratch" | "sample">("scratch");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const w = useWords();

  useEffect(() => {
    if (!ai.supplied) void refreshCodex();
  }, [ai.supplied, refreshCodex]);

  // (nothing to ask: a company's plan is already open, with the AI supplied and one layout)
  const nothingToAsk = steps.length === 0;
  useEffect(() => {
    if (nothingToAsk) completeOnboarding();
  }, [nothingToAsk, completeOnboarding]);

  const index = steps.indexOf(visibleStep);
  const goNext = () => {
    const next = steps[index + 1];
    if (next) setStep(next);
  };

  const chooseMode = (next: ExperienceMode) => setLocalMode(next);

  /** `picked` is a choice made by the same key press that goes on: it has not reached state yet. */
  type Picked = { mode?: ExperienceMode; kind?: "scratch" | "sample" };
  const finish = async (opts?: { skipProject?: boolean } & Picked) => {
    const pickedMode = opts?.mode ?? mode;
    setError(null);
    // Skipping provider sign-in keeps the picked mode; Settings can switch it later.
    setMode(pickedMode);
    if (!opts?.skipProject && !hasSavedWork) {
      const nameError = projectNameError(name);
      if (nameError) {
        setError(nameError);
        setStep("project");
        return;
      }
      setBusy(true);
      const result = await prepareNewProject({
        name,
        kind: opts?.kind ?? kind,
        hasSavedWork,
        confirmedReplace: false,
      });
      setBusy(false);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      applyPreparedProject(result.project);
      setChatRevealed(layoutFor(pickedMode).profile.revealChatOnStart({ hasSavedWork: false, projectKind: result.project.kind }));
    } else {
      setChatRevealed(layoutFor(pickedMode).profile.revealChatOnStart({ hasSavedWork: true }));
    }
    completeOnboarding();
  };

  const last = index >= steps.length - 1;
  // A new step takes the focus to its heading, so the keyboard and a screen reader
  // start from the top of it instead of from a control that is gone.
  const stepRef = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement>(null);
  // Every step, the first one too, starts at its top: a scrolled short window would otherwise hide the new heading.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
    stepRef.current?.querySelector("h1")?.focus({ preventScroll: true });
  }, [visibleStep]);
  // Enter goes on: Continue on the early steps, Create (or Open) house on the last.
  const submit = (event?: FormEvent, picked?: Picked) => {
    event?.preventDefault();
    if (!last) goNext();
    else if (!busy) void finish(picked);
  };

  if (nothingToAsk) return null;
  return (
    <div
      data-hearth-onboarding-flow
      className={cn(
        "relative isolate flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground",
        // Below the desktop titlebar, which owns the top strip and the window buttons.
        chrome.dragRegion && "pt-(--hearth-titlebar-height)",
      )}
    >
      <DesktopDragStrip />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(70%_55%_at_50%_0%,var(--muted),transparent)] dark:bg-[radial-gradient(70%_55%_at_50%_0%,color-mix(in_oklch,var(--muted)_80%,transparent),transparent)]"
      />
      <div aria-hidden="true" className="hearth-grain" />

      <header className="flex shrink-0 items-center justify-between gap-3 px-4 pt-3 sm:px-6 sm:pt-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <HearthLogo size={28} className="shrink-0" />
          <span className="translate-y-[1.8px] font-hearth text-xl leading-none text-foreground">
            {w.t("shell:brand.name")}
          </span>
          <span className="truncate border-l border-border pl-2.5 text-sm text-muted-foreground max-sm:hidden">
            {w.t("shell:onboarding.tagline")}
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          className="text-muted-foreground"
          data-hearth-onboarding-skip
          onClick={() => void finish({ skipProject: true })}
          disabled={busy}
        >
          {w.t("shell:onboarding.skip")}
        </Button>
      </header>

      <main ref={scroller} className="flex min-h-0 flex-1 overflow-y-auto px-4 sm:px-6">
        <form
          noValidate
          onSubmit={submit}
          className="m-auto flex w-full max-w-2xl flex-col items-center pt-6 pb-14 text-center sm:pt-8 sm:pb-20"
        >
          <StepProgress index={index} count={steps.length} />
          <div
            key={visibleStep}
            ref={stepRef}
            className="mt-5 w-full duration-(--duration-slow) ease-(--ease-smooth-out) motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2"
          >
            {visibleStep === "experience" ? (
              <ExperienceStep mode={mode} onChange={chooseMode} onCommit={(picked) => submit(undefined, { mode: picked })} />
            ) : null}
            {visibleStep === "codex" ? (
              <CodexStep
                mode={mode}
                busy={busy}
                onBusy={setBusy}
                onError={setError}
                onRefresh={() => void refreshCodex()}
              />
            ) : null}
            {visibleStep === "project" ? (
              <ProjectStep
                name={name}
                kind={kind}
                inFolder={houses.persistence === "desktop"}
                onName={setName}
                onKind={setKind}
                onCommit={(picked) => submit(undefined, { kind: picked })}
              />
            ) : null}
          </div>

          {error ? (
            <p role="alert" className="mt-6 max-w-md text-sm text-pretty text-destructive">
              {error}
            </p>
          ) : null}

          <div className="mt-10 flex w-full items-center justify-center gap-2">
            {index > 0 ? (
              <Button type="button" variant="ghost" size="lg" onClick={() => setStep(steps[index - 1]!)}>
                <ArrowLeft data-icon="inline-start" />
                {w.t("shell:onboarding.back")}
              </Button>
            ) : null}
            <Button type="submit" size="lg" className="min-w-36" disabled={last && busy}>
              {last
                ? busy
                  ? w.t("shell:onboarding.working")
                  : hasSavedWork
                    ? w.t("shell:onboarding.openHouse")
                    : w.t("shell:onboarding.createHouse")
                : w.t("shell:onboarding.continue")}
              {last && busy ? null : <ArrowRight data-icon="inline-end" />}
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
}

/** Where the person is in the flow: one short bar per step, the current one long. */
function StepProgress({ index, count }: { index: number; count: number }) {
  const w = useWords();
  return (
    <div className="flex flex-col items-center gap-2.5">
      <div aria-hidden="true" className="flex items-center gap-1.5">
        {Array.from({ length: count }, (_, i) => (
          <span
            key={i}
            className={cn(
              "h-1 rounded-full transition-[width,background-color] duration-(--duration-slow) ease-(--ease-smooth-out)",
              i === index ? "w-6 bg-foreground" : i < index ? "w-3 bg-foreground/45" : "w-3 bg-foreground/15",
            )}
          />
        ))}
      </div>
      <p className="text-micro tracking-[0.14em] text-muted-foreground uppercase">
        {w.t("shell:onboarding.step", { step: index + 1, steps: count })}
      </p>
    </div>
  );
}

/** The heading and line every step opens with, centred. */
function StepIntro({ id, title, detail }: { id?: string; title: string; detail: string }) {
  return (
    <>
      <h1 id={id} tabIndex={-1} className="font-heading outline-none text-3xl tracking-tight text-balance text-foreground sm:text-4xl">
        {title}
      </h1>
      <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-pretty text-muted-foreground sm:text-base">
        {detail}
      </p>
    </>
  );
}

function ExperienceStep({
  mode,
  onChange,
  onCommit,
}: {
  mode: ExperienceMode;
  onChange: (mode: ExperienceMode) => void;
  onCommit: (mode: ExperienceMode) => void;
}) {
  const w = useWords();
  const titleId = useId();
  return (
    <div>
      <StepIntro id={titleId} title={w.t("shell:onboarding.howTitle")} detail={w.t("shell:onboarding.howDetail")} />
      <ChoiceGroup
        aria-labelledby={titleId}
        className="mt-8 text-left sm:mt-10 sm:grid-cols-2"
        value={mode}
        onValueChange={onChange}
        onCommit={onCommit}
        options={[
          {
            value: "beginner",
            title: w.t("shell:mode.simple"),
            body: w.t("shell:onboarding.simpleDetail"),
            media: <SimplePicture />,
          },
          {
            value: "architect",
            title: w.t("shell:mode.architect"),
            body: w.t("shell:onboarding.architectDetail"),
            media: <ArchitectPicture />,
          },
        ]}
      />
    </div>
  );
}

/** Longest the step says "checking" before it trusts what it already knows. */
const PARTNER_CHECK_MS = 5_000;

function CodexStep({
  mode,
  busy,
  onBusy,
  onError,
  onRefresh,
}: {
  mode: ExperienceMode;
  busy: boolean;
  onBusy: (value: boolean) => void;
  onError: (value: string | null) => void;
  onRefresh: () => void;
}) {
  const codex = useExperienceStore((s) => s.codex);
  const { ai } = usePlatform();
  const w = useWords();
  const [listedPartners, setPartners] = useState<HearthAccountSettings["partners"]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  // ChatGPT's own sign-in check also counts, so the list never says "not seen"
  // under a heading that says ChatGPT is connected.
  const chatgptSignedIn = Boolean(codex?.authenticated && (!codex.partner || codex.partner === "codex"));
  const partners = listedPartners.map((partner) =>
    partner.id === "codex" && chatgptSignedIn ? { ...partner, installed: true, authenticated: true } : partner,
  );
  // Whether the partner list has answered, either way.
  const [answered, setAnswered] = useState(false);
  const [connecting, setConnecting] = useState<StudioProviderId | null>(null);
  // The partner check can hang. It may add "ready" later, but never holds the step.
  const [checkTimedOut, setCheckTimedOut] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setCheckTimedOut(true), PARTNER_CHECK_MS);
    return () => clearTimeout(timer);
  }, []);

  const applySettings = (settings: HearthAccountSettings) => {
    setAnswered(true);
    if (settings.partners.length) setPartners(settings.partners);
    setSelected(settings.selected);
  };

  const loadPartners = () => {
    void fetchAccountSettings()
      .then(applySettings)
      .catch(() => setAnswered(true));
  };

  useEffect(() => {
    let active = true;
    void fetchAccountSettings()
      .then((settings) => {
        if (active) applySettings(settings);
      })
      .catch(() => {
        if (active) setAnswered(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshAll = () => {
    onRefresh();
    void loadPartners();
  };

  // Name the partner Hearth will design with, not merely the first signed in.
  const connectedPartner =
    partners.find((p) => p.id === selected && p.authenticated) ??
    partners.find((p) => p.authenticated) ??
    (codex?.authenticated
      ? !codex.partner || codex.partner === "codex"
        ? { id: "codex", label: w.t("shell:onboarding.chatgpt"), installed: true, authenticated: true, canDesign: true }
        : { id: codex.partner, label: codex.partnerLabel || w.t("shell:onboarding.yourAi"), installed: true, authenticated: true, canDesign: true }
      : undefined);
  const anyAuthenticated = Boolean(connectedPartner);
  // ChatGPT names its plan once Hearth has read it: "ChatGPT Plus", "ChatGPT Free".
  const chatgptPlan = chatgptSignedIn ? codex?.plan : undefined;
  const connectedName =
    connectedPartner?.id === "codex" && chatgptPlan ? `${connectedPartner.label} ${chatgptPlan}` : connectedPartner?.label;
  // Settled once anything has answered: a sign-in, the probe, or the partner list.
  const checking = !anyAuthenticated && !codex && partners.length === 0 && !answered && !checkTimedOut;
  const canSignIn = !checking;

  const connect = async (providerId: string, providerLabel: string) => {
    onError(null);
    const provider = providerId as StudioProviderId;
    setConnecting(provider);
    onBusy(true);
    const result = await startProviderLogin(provider);
    onBusy(false);
    setConnecting(null);
    if (!result.authenticated) {
      onError(result.message ?? w.t("shell:onboarding.notSignedIn", { partner: providerLabel }));
    }
    refreshAll();
  };

  // Once one is connected, that one is all there is to say; until then, the ones on this computer that could be.
  const listed = anyAuthenticated ? partners.filter((p) => p.id === connectedPartner?.id && p.authenticated) : offeredProviders(partners).filter((p) => p.installed);
  // Fall back to the ChatGPT-only probe when the partner list is empty
  // (older helper, or account endpoint unreachable).
  const showLegacyChatGpt = partners.length === 0 && !ai.needsPairing && !codex?.authenticated;
  // In a browser, chatting waits on Hearth on this computer until an AI answers through it.
  const showLink = ai.needsPairing && canSignIn && !anyAuthenticated;

  return (
    <div>
      <StepIntro
        title={
          anyAuthenticated
            ? w.t("shell:onboarding.connected", { partner: connectedName ?? "" })
            : checking
              ? w.t("shell:onboarding.checking")
              : w.t("shell:onboarding.connect")
        }
        detail={
          anyAuthenticated
            ? connectedPartner?.id === "codex" && chatgptPlan === "Free"
              ? w.t("shell:onboarding.usesAccountFree")
              : w.t("shell:onboarding.usesAccount")
            : checking
              ? w.t("shell:onboarding.checkingDetail")
              : w.t("shell:onboarding.connectDetail")
        }
      />
      <Panel aria-live="polite" className="mx-auto mt-8 max-w-md rounded-2xl px-5 py-4 text-left sm:mt-10">
        <PanelTitle className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              "size-1.5 rounded-full",
              anyAuthenticated ? "bg-success" : checking ? "animate-pulse bg-foreground/40" : "bg-foreground/25",
            )}
          />
          {w.t("shell:onboarding.status")}
        </PanelTitle>
        {listed.length > 0 ? (
          <ul className="mt-2 grid gap-2">
            {listed.map((partner) => (
              <li key={partner.id} className="flex items-center justify-between gap-3 text-sm leading-relaxed">
                <span>
                  <span className="font-medium">{partner.label}</span>
                  <span className="text-muted-foreground">
                    {" — "}
                    {partner.authenticated
                      ? partner.id === "codex" && chatgptPlan
                        ? w.t("shell:onboarding.signedInWith", { plan: chatgptPlan })
                        : w.t("shell:onboarding.signedIn")
                      : partner.installed
                        ? w.t("shell:onboarding.installed")
                        : w.t("shell:onboarding.notSeen")}
                  </span>
                </span>
                {canSignIn && partner.installed && !partner.authenticated ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void connect(partner.id, partner.label)}
                  >
                    {connecting === partner.id ? w.t("shell:onboarding.opening") : w.t("shell:onboarding.connectPartner", { partner: partner.label })}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm leading-relaxed">
            {codex ? describeCodex(codex) : w.t("shell:onboarding.looking")}
          </p>
        )}
        {anyAuthenticated ? (
          <p className="mt-2 text-xs text-muted-foreground">
            {w.t("shell:onboarding.modeReady", { mode: mode === "architect" ? w.t("shell:mode.architect") : w.t("shell:mode.simple") })}
          </p>
        ) : null}
      </Panel>
      <div className="mt-4 flex flex-wrap justify-center gap-2 empty:hidden">
        {showLegacyChatGpt ? (
          <Button type="button" onClick={() => void connect("codex", w.t("shell:onboarding.chatgpt"))} disabled={busy}>
            {busy ? w.t("shell:onboarding.opening") : w.t("shell:onboarding.connect")}
          </Button>
        ) : null}
        {anyAuthenticated ? null : (
          <Button type="button" variant="outline" onClick={refreshAll} disabled={busy}>
            {w.t("shell:onboarding.refresh")}
          </Button>
        )}
      </div>
      {showLink ? (
        <div className="mx-auto mt-4 max-w-md text-left">
          <DaemonPairing onPaired={() => refreshAll()} />
        </div>
      ) : null}
    </div>
  );
}

function ProjectStep({
  name,
  kind,
  inFolder,
  onName,
  onKind,
  onCommit,
}: {
  name: string;
  kind: "scratch" | "sample";
  /** The house is kept in a folder of its own (the desktop app). */
  inFolder: boolean;
  onName: (value: string) => void;
  onKind: (value: "scratch" | "sample") => void;
  onCommit: (kind: "scratch" | "sample") => void;
}) {
  const w = useWords();
  const titleId = useId();
  return (
    <div>
      <StepIntro
        id={titleId}
        title={w.t("shell:onboarding.startTitle")}
        detail={inFolder ? w.t("shell:onboarding.inFolder") : w.t("shell:onboarding.inBrowser")}
      />
      <div className="mt-8 grid gap-6 text-left sm:mt-10">
        <div className="mx-auto grid w-full max-w-sm gap-1.5">
          <label className="grid gap-1.5">
            <PanelTitle>{w.t("shell:onboarding.houseName")}</PanelTitle>
            <Input
              value={name}
              onChange={(e) => onName(e.target.value)}
              placeholder={w.t("shell:onboarding.namePlaceholder")}
              autoComplete="off"
              className="h-11 rounded-xl bg-card px-3.5 text-base md:text-base dark:bg-card"
            />
          </label>
          {inFolder ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {w.t("shell:onboarding.folderNote", { folder: sanitizeProjectName(name) })}
            </p>
          ) : null}
        </div>
        <ChoiceGroup
          aria-labelledby={titleId}
          className="sm:grid-cols-2"
          value={kind}
          onValueChange={onKind}
          onCommit={onCommit}
          options={[
            {
              value: "scratch",
              title: w.t("shell:onboarding.scratch"),
              body: w.t("shell:onboarding.scratchDetail"),
              media: <ScratchPicture />,
            },
            {
              value: "sample",
              title: w.t("shell:onboarding.sample"),
              body: w.t("shell:onboarding.sampleDetail"),
              media: <SamplePicture />,
            },
          ]}
        />
      </div>
    </div>
  );
}
