"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentEvent, HearthModelInfo, UserInputPart } from "@/agent/contracts";
import { modelSelectionForCatalog, resolvePreferredStudioProvider, resolveStudioModel, type HearthProviderInfo, type StudioProviderId, type StudioProviderPreference } from "@/agent/providers";
import { ScreenExecutor } from "@/agent/executor/screen-executor";
import { wholeHouseBrief } from "@/service/completion-rules";
import { PRACTICE_ADDRESS } from "./practice-socket";
import { reviewPlanLayer } from "./visual-review";
import { capturePairingTokenFromUrl } from "@/editor/ai/daemon-token";
import { useExperienceStore } from "@/editor/experience/store";
import {
  clearPendingDesignProviderPreference,
  loadPendingDesignProviderPreference,
  subscribeDesignProviderPreferenceChanged,
} from "@/editor/experience/provider-preference-events";
import { getSharedAgentClient, type AgentClient, type AgentClientStatus } from "./agent-client";
import { resolveAgentEndpoint } from "./endpoint";
import { platform } from "@/platform";
import { setScreenRunner } from "@/editor/served-turns";
import {
  loadAiSettings,
  saveAiSettings,
  useAiSettings,
  type AiSettings,
} from "@/editor/ai/settings";

/** Whether the AI can draw yet: still finding out, ready, or waiting for a sign-in. */
export type AgentConnection = "connecting" | "connected" | "needs-sign-in";

interface AgentAuthState {
  authenticated: boolean;
  authMethod: "chatgpt" | "api-key" | "none";
  connection: AgentConnection;
}

/** How long to keep saying "connecting" before offering sign-in instead. */
const CONNECT_GIVE_UP_MS = 60_000;

/**
 * Messages that begin a whole house, marked by the chat as they are sent: a
 * first ask on an empty lot, or one of the empty-lot starters. Keyed by the
 * exact parts handed to the send path, so the mark cannot leak to a later turn.
 */
const wholeHouseInputs = new WeakSet<UserInputPart[]>();

export function markWholeHouseInput(input: UserInputPart[]): void {
  wholeHouseInputs.add(input);
}

/** Whole-house turns get the completeness check and note even when the wording is short. */
export function isWholeHouseTurnInput(input: UserInputPart[]): boolean {
  return wholeHouseInputs.has(input) || wholeHouseBrief(input);
}

export interface UseAgentResult {
  client: AgentClient;
  models: HearthModelInfo[];
  providers: HearthProviderInfo[];
  auth: AgentAuthState;
  settings: AiSettings;
  setSettings: (next: Partial<AiSettings>) => void;
  pendingProviderPreference: StudioProviderPreference | null;
  applyPendingProviderPreference: () => void;
  connected: boolean;
  /** Public demo supplies the design partner, so the composer stays open while it starts. */
  hosted: boolean;
  rehearsalName: string | null;
  usageLimit: { message: string; resetAt?: string } | null;
  login: (method?: "chatgpt" | "chatgptDeviceCode", provider?: StudioProviderId) => void;
  refreshProvider: (provider: StudioProviderId) => void;
}

function rehearsalFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return new URL(window.location.href).searchParams.get("rehearsal");
  } catch {
    return null;
  }
}

function stripRehearsalParam(): void {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("rehearsal")) return;
    url.searchParams.delete("rehearsal");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    /* ignore */
  }
}

function persistModelSelection(
  current: AiSettings,
  models: readonly HearthModelInfo[],
  picked: { model: string; provider: StudioProviderId },
): void {
  const resolved = resolveStudioModel(current.model, models);
  const matched = models.find((model) => model.id === picked.model)
    ?? models.find((model) => model.id === resolved.id);
  if (!matched || picked.model === current.model) return;
  const keptEffort = resolved.effort && matched.efforts.includes(resolved.effort)
    ? resolved.effort
    : matched.defaultEffort || current.effort;
  const next = {
    ...current,
    model: picked.model,
    effort: matched.efforts.includes(keptEffort) ? keptEffort : matched.defaultEffort || current.effort,
  };
  saveAiSettings(next);
}

export function useAgent(): UseAgentResult {
  const client = useMemo(() => getSharedAgentClient(), []);
  const [status, setStatus] = useState<AgentClientStatus>(client.getStatus());
  const [models, setModels] = useState<HearthModelInfo[]>([]);
  const [providers, setProviders] = useState<HearthProviderInfo[]>([]);
  // Null until the host itself answers. Until then, what onboarding already
  // learned about the sign-in stands in, so a known sign-in never reads as missing.
  const [hostAuth, setHostAuth] = useState<Omit<AgentAuthState, "connection"> | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const probe = useExperienceStore((s) => s.codex);
  const [hosted, setHosted] = useState(false);
  const hostedRef = useRef(false);
  const hostedDefaultAppliedRef = useRef(false);
  const settings = useAiSettings();
  const [pendingPreference, setPendingPreference] = useState<StudioProviderPreference | null>(loadPendingDesignProviderPreference);
  const [usageLimit, setUsageLimit] = useState<UseAgentResult["usageLimit"]>(null);
  const modelsRef = useRef<HearthModelInfo[]>([]);
  const providersRef = useRef<HearthProviderInfo[]>([]);
  const pendingPreferenceRef = useRef<StudioProviderPreference | null>(pendingPreference);
  const rehearsalName = useMemo(() => rehearsalFromUrl(), []);

  const executor = useMemo(
    () =>
      new ScreenExecutor({
        reviewVisual: (model, systemId) => reviewPlanLayer(client, model, systemId),
      }),
    [client],
  );

  // This window can be asked, by the house service, for what needs a screen on a turn the service runs: pictures, moving the view, the walkthrough.
  useEffect(() => {
    setScreenRunner((turnId, tool, args, signal) => executor.run(tool, args, turnId, signal));
    return () => setScreenRunner(null);
  }, [executor]);

  const applyPendingProviderPreference = useCallback(() => {
    const preference = pendingPreferenceRef.current;
    if (!preference || !modelsRef.current.length) return;
    const preferredProvider = resolvePreferredStudioProvider(providersRef.current, preference);
    if (!preferredProvider) return;
    const current = loadAiSettings();
    const picked = modelSelectionForCatalog(
      current.model,
      modelsRef.current,
      providersRef.current,
      preferredProvider,
      true,
    );
    if (picked.provider !== preferredProvider) return;
    persistModelSelection(current, modelsRef.current, picked);
    pendingPreferenceRef.current = null;
    setPendingPreference(null);
    clearPendingDesignProviderPreference();
  }, []);

  useEffect(() => subscribeDesignProviderPreferenceChanged((preference) => {
    pendingPreferenceRef.current = preference;
    setPendingPreference(preference);
  }), []);

  useEffect(() => {
    capturePairingTokenFromUrl();
    if (rehearsalName) {
      saveAiSettings({ ...loadAiSettings(), rehearsal: true });
      stripRehearsalParam();
    }
  }, [rehearsalName]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const endpoint = await resolveAgentEndpoint();
      if (cancelled) return;
      if (!endpoint) {
        if (settings.rehearsal || rehearsalName) {
          client.connect({ url: PRACTICE_ADDRESS, token: "" });
          return;
        }
        if (client.isOfflinePractice()) client.close();
        setUnreachable(true);
        return;
      }
      if (endpoint.hosted) {
        hostedRef.current = true;
        setHosted(true);
      }
      client.connect(endpoint);
      // The shared connection may already be open from onboarding, whose
      // answer arrived before this studio listened. Ask again rather than
      // waiting for the next periodic check.
      void client.sendWhenReady({ type: "models.list" });
    })();
    return () => {
      cancelled = true;
    };
  }, [client, rehearsalName, settings.rehearsal]);

  useEffect(() => {
    const offStatus = client.onStatus(setStatus);
    const offEvent = client.onEvent(handleEvent);
    return () => {
      offStatus();
      offEvent();
    };

    function handleEvent(event: AgentEvent): void {
      if (event.type === "host.ready") {
        modelsRef.current = event.models;
        providersRef.current = event.providers ?? [];
        setModels(event.models);
        setProviders(event.providers ?? []);
        const current = loadAiSettings();
        const picked = modelSelectionForCatalog(
          current.model,
          event.models,
          event.providers ?? [],
          event.defaultProvider,
        );
        if (hostedRef.current && !hostedDefaultAppliedRef.current && event.models.length) {
          const model = event.models.find((item) => item.id === picked.model);
          if (model) {
            saveAiSettings({ ...current, model: picked.model, effort: model.defaultEffort });
            hostedDefaultAppliedRef.current = true;
          }
        } else {
          persistModelSelection(current, event.models, picked);
        }
        const next = {
          authenticated: event.account.authenticated,
          authMethod: event.account.authMethod,
        };
        setHostAuth(next);
        useExperienceStore.getState().setCodex({
          installed: event.account.installed,
          authenticated: next.authenticated,
          authMethod: next.authMethod,
          plan: event.account.plan,
          message: event.account.message,
          partner: event.account.partner,
          partnerLabel: event.account.partnerLabel,
          source: platform().ai.source,
        });
        return;
      }
      if (event.type === "host.auth.changed") {
        setHostAuth({ authenticated: event.authenticated, authMethod: event.authMethod });
        const current = useExperienceStore.getState().codex;
        useExperienceStore.getState().setCodex({
          installed: current?.installed ?? true,
          authenticated: event.authenticated,
          authMethod: event.authMethod,
          source: current?.source ?? platform().ai.source,
        });
        return;
      }
      if (event.type === "host.login.pending") {
        if (event.authUrl) platform().ai.showSignInPage(event.authUrl);
        return;
      }
      if (event.type === "error" && event.code === "usageLimitExceeded") {
        setUsageLimit({ message: event.message });
        return;
      }
    }
  }, [client]);

  useEffect(() => {
    if (hostAuth) return;
    const timer = setTimeout(() => setUnreachable(true), CONNECT_GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [hostAuth]);

  const probeAuthenticated = probe?.authenticated ?? false;
  const probeAuthMethod = probe?.authMethod;
  const auth = useMemo<AgentAuthState>(() => {
    if (hostAuth) {
      return { ...hostAuth, connection: hostAuth.authenticated ? "connected" : "needs-sign-in" };
    }
    if (unreachable || status === "error") {
      return { authenticated: false, authMethod: "none", connection: "needs-sign-in" };
    }
    // Still waiting on the host. A sign-in onboarding already saw keeps the
    // composer open; sends wait for the connection on their own.
    return probeAuthenticated
      ? { authenticated: true, authMethod: probeAuthMethod ?? "chatgpt", connection: "connecting" }
      : { authenticated: false, authMethod: "none", connection: "connecting" };
  }, [hostAuth, probeAuthenticated, probeAuthMethod, status, unreachable]);

  const setSettings = useCallback((next: Partial<AiSettings>) => {
    saveAiSettings({ ...loadAiSettings(), ...next });
  }, []);

  const login = useCallback(
    (method: "chatgpt" | "chatgptDeviceCode" = "chatgpt", provider?: StudioProviderId) => {
      client.send({ type: "auth.login", method, provider });
    },
    [client],
  );

  const refreshProvider = useCallback((provider: StudioProviderId) => {
    client.send({ type: "provider.refresh", provider });
  }, [client]);

  return {
    client,
    models,
    providers,
    auth,
    settings,
    setSettings,
    pendingProviderPreference: pendingPreference,
    applyPendingProviderPreference,
    connected: status === "ready" || Boolean(rehearsalName) || settings.rehearsal,
    hosted,
    rehearsalName,
    usageLimit,
    login,
    refreshProvider,
  };
}
