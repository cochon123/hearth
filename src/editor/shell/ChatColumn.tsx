"use client";

import { readDressingPick } from "@hearth/look/props/dressing-selection";
import { describePicked } from "@/explore/ui/labels";
import { memo, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useExploreStore } from "@/explore/store";
import { useSelectionChatStore, beginSelectionPrompt, finishSelectionPrompt, attachSelectionPromptTurn } from "@/explore/ui/selection-chat-store";
import type { UserInputPart } from "@/agent/contracts";
import { resolveStudioModel, deriveLockedStudioProvider } from "@/agent/providers";
import { lazyComponent } from "@/lib/lazy-component";
import { ImagePreviewProvider } from "@/editor/chat/image/ExpandedImagePreview";
import { DraftHero, StarterPromptChips, useStarterQuestion } from "@/editor/chat/timeline/DraftHero";
import { useOpenPanelRows } from "@/editor/chat/timeline/panel-rows";
import { followTimelineEnd } from "@/editor/chat/timeline/timeline-context";
import { DRAFT_TAGLINE } from "@/editor/chat/timeline/copy";
import { useCanvasEffects } from "@/editor/canvas/agent-effects";
import { useAgentChrome, useThreadView } from "@/editor/chat/AgentSession";
import { kindLabel } from "@/core/model/element-labels";
import { useBrand, useBrandName } from "@/shell/LayoutProvider";
import { useEditorStore } from "@/editor/store";
import { composerIsSignedIn } from "@/editor/chat/composer/composer-actions";
import { startsWholeHouse } from "@/editor/ai/suggestions";
import { markWholeHouseInput } from "@/agent/client/use-agent";
import { coerceEffort, modelById, snapComposerSelection } from "@/editor/chat/composer/model-picker";
import { capacitySwitchTarget } from "@/agent/capacity";
import { cn } from "@/lib/cn";
import { WALKTHROUGH_ASK_EVENT } from "@/explore/ui/walkthrough-tools";
import { pickInWalkthrough } from "@/explore/pick";
import { handViewBack } from "@/editor/view-hold";

// The text editor (Lexical), the virtualized timeline and the markdown renderer are most of what the chat weighs, and the first screen needs none of them: they load as soon as the shell has
// painted, while the person is still looking at the house. Until then the chat column shows its frame.
const ComposerSurface = lazyComponent(
  () => import("@/editor/chat/composer/ComposerSurface").then((m) => ({ default: m.ComposerSurface })),
  <div className="mx-4 mb-4 h-11 rounded-xl border border-border" aria-hidden />,
);
const MessagesTimeline = lazyComponent(() => import("@/editor/chat/timeline/MessagesTimeline").then((m) => ({ default: m.MessagesTimeline })));

export const ChatColumn = memo(function ChatColumn({
  draft,
  onSend,
  overlay,
  floatingComposer = false,
}: {
  draft: boolean;
  onSend: (parts: UserInputPart[]) => void | Promise<string>;
  overlay?: boolean;
  floatingComposer?: boolean;
}) {
  const host = useSelectionChatStore((s) => s.composerHost);
  const houseMoveMessage = useEditorStore((s) => s.houseMoveMessage);
  // With the chat away, the composer rides in the walkthrough's card.
  const inCard = Boolean(host) && floatingComposer;
  useLayoutEffect(() => {
    useSelectionChatStore.setState({ floating: floatingComposer });
  }, [floatingComposer]);
  // A first ask on an empty lot, or an empty-lot starter, begins a whole
  // house. Say so with the message instead of guessing from its wording.
  const send = useCallback((parts: UserInputPart[], prompt?: string) => {
    followTimelineEnd();
    handViewBack();
    if (startsWholeHouse(useEditorStore.getState().model, prompt)) markWholeHouseInput(parts);
    return onSend(parts);
  }, [onSend]);
  const pickPrompt = useCallback((prompt: string) => void send([{ type: "text", text: prompt }], prompt), [send]);

  return (
    <ImagePreviewProvider>
      <SelectionPromptLifecycle />
      <WalkthroughAskBridge onSend={send} />
      {inCard && host ? createPortal(<ChatComposer onSend={send} variant="floating" />, host) : null}
      <div
        className={cn(
          "relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background",
          overlay && "shadow-xl",
        )}
        data-hearth-chat
        data-hearth-chat-overlay={overlay ? "true" : undefined}
      >
        <div aria-hidden="true" className="hearth-grain" />
        {houseMoveMessage && <p role="status" className="relative mx-4 mt-3 text-sm text-muted-foreground">{houseMoveMessage}</p>}
        {draft ? (
          <div
            className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-6 py-6"
            data-hearth-draft-hero
          >
            <DraftHero onPickPrompt={pickPrompt} />
            <div className="mt-2">
              {floatingComposer || inCard ? null : <ChatComposer onSend={send} variant="hero" />}
            </div>
          </div>
        ) : (
          <>
            <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" data-hearth-messages-timeline>
              <ThreadMessages onPickPrompt={pickPrompt} />
            </div>
            <div className="shrink-0 px-3 pb-3" style={{ viewTransitionName: overlay ? undefined : "hearth-composer" }}>
              {floatingComposer || inCard ? null : <ChatComposer onSend={send} variant="docked" />}
            </div>
          </>
        )}
      </div>
    </ImagePreviewProvider>
  );
});

const ThreadMessages = memo(function ThreadMessages({
  onPickPrompt,
}: {
  onPickPrompt: (prompt: string) => void;
}) {
  const chrome = useAgentChrome();
  const stream = useThreadView();
  const effects = useCanvasEffects();
  const capacitySwitch = capacitySwitchTarget(chrome.agent.models, chrome.agent.settings.model);
  const rows = useOpenPanelRows(stream.view.rows);

  if (rows.length === 0) {
    return <EmptyConversation onPickPrompt={onPickPrompt} />;
  }

  return (
    <MessagesTimeline
      // A new conversation opens at its end with its own follow and open rows.
      key={chrome.threadId}
      rows={rows}
      onRevertTurn={chrome.revert}
      onRetry={(turnId) => void chrome.retry(turnId)}
      capacitySwitch={capacitySwitch}
      onSwitchCapacity={(turnId) => {
        if (capacitySwitch) {
          chrome.agent.setSettings({
            model: capacitySwitch.id,
            effort: coerceEffort(
              modelById(chrome.agent.models, capacitySwitch.id),
              chrome.agent.settings.effort,
            ),
          });
        }
        void chrome.retry(turnId);
      }}
      onAnswer={(requestId, answers) => void chrome.answer(requestId, answers)}
      onHoverIds={(ids) => effects.onHover(ids ?? [])}
      onClickIds={(ids) => effects.onClick(ids)}
      onLoadEarlier={stream.hasEarlier ? () => void chrome.loadEarlier() : undefined}
    />
  );
});

function EmptyConversation({ onPickPrompt }: { onPickPrompt: (prompt: string) => void }) {
  const { title, prompts } = useStarterQuestion();
  const brand = useBrand();
  const brandName = useBrandName();
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8 pb-8 text-center" data-hearth-empty-conversation>
      <brand.Mark size={84} alt={brandName} className="mb-5" />
      <h1 className="font-heading text-xl font-medium tracking-tight text-foreground">{title}</h1>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
        {DRAFT_TAGLINE}
      </p>
      <StarterPromptChips prompts={prompts} onPickPrompt={onPickPrompt} className="mt-6 max-w-md" />
    </div>
  );
}

const ChatComposer = memo(function ChatComposer({
  onSend,
  variant,
}: {
  onSend: (parts: UserInputPart[]) => void | Promise<string>;
  variant: "hero" | "docked" | "floating";
}) {
  const chrome = useAgentChrome();
  const agent = chrome.agent;
  const picked = useExploreStore((s) => s.picked);
  const decorationLabel = useExploreStore(s => s.picked && readDressingPick(s.picked.elementId) ? describePicked(s.shownVisit, s.picked).title : null);
  const exploring = useEditorStore((s) => s.viewMode === "explore");
  const lastThreadId = useRef(chrome.threadId);
  const selection = useEditorStore((s) => s.selection);
  // Narrow slice: the label only needs element kinds, not the whole model.
  // A whole-model selector would re-render the composer on every streamed
  // agent edit (the reducer mints a new model object per command).
  const selectionLabel = useEditorStore((s) =>
    s.selection.length === 0 ? "" : selectionLabelFor(s.model.elements, s.selection),
  );
  const lockedProvider = deriveLockedStudioProvider({
    started: chrome.discussionStarted,
    threadModel: chrome.threadModel,
    selectedModel: agent.settings.model,
    catalog: agent.models,
  });
  const preserveSelectedModel = Boolean(
    lockedProvider && resolveStudioModel(agent.settings.model, agent.models).provider !== lockedProvider,
  );
  const selectionInput = {
    selectedModel: agent.settings.model,
    selectedEffort: agent.settings.effort,
    threadModel: chrome.threadModel,
    threadEffort: chrome.threadEffort,
    lockedProvider,
    catalog: agent.models,
    providers: agent.providers,
  };
  const snapped = snapComposerSelection(selectionInput);
  useEffect(() => {
    if (lockedProvider || !agent.pendingProviderPreference) return;
    agent.applyPendingProviderPreference();
  }, [agent.applyPendingProviderPreference, agent.models, agent.pendingProviderPreference, agent.providers, lockedProvider]);
  useEffect(() => {
    if (snapped.model === agent.settings.model && snapped.effort === agent.settings.effort) return;
    // A conversation stays with its AI, but that must not overwrite a new
    // default chosen in settings while the conversation is still open.
    if (preserveSelectedModel) return;
    agent.setSettings({ model: snapped.model, effort: snapped.effort });
  }, [agent, agent.settings.effort, agent.settings.model, preserveSelectedModel, snapped.effort, snapped.model]);
  // Opening another conversation brings back its AI and care. Runs after the
  // snap above so the restored choice is the one that sticks.
  useEffect(() => {
    if (lastThreadId.current === chrome.threadId) return;
    lastThreadId.current = chrome.threadId;
    if (preserveSelectedModel) return;
    const restored = snapComposerSelection({ ...selectionInput, switchedThread: true });
    if (restored.model === agent.settings.model && restored.effort === agent.settings.effort) return;
    agent.setSettings({ model: restored.model, effort: restored.effort });
  });
  const selectedProviderId = resolveStudioModel(snapped.model, agent.models).provider;
  const selectedProvider = agent.providers.find((provider) => provider.id === selectedProviderId);
  const selectedProviderReady = selectedProviderId === "codex"
    ? agent.auth.authenticated
    : Boolean(selectedProvider?.authenticated || selectedProvider?.status === "ready");

  return (
    <ComposerSurface
      threadId={chrome.threadId}
      running={chrome.running}
      stopping={chrome.stopping}
      blockingQuestion={chrome.blockingQuestion}
      models={agent.models}
      providers={agent.providers}
      settings={{ ...agent.settings, model: snapped.model, effort: snapped.effort }}
      onSettings={(next) => agent.setSettings(next)}
      onSend={(parts) => {
        // The chat beside the view shows the message going out; the card has done its job.
        if (variant !== "floating") letGoOfCard();
        const run = variant === "floating" ? beginSelectionPrompt(chrome.threadId) : null;
        void Promise.resolve(onSend(parts)).then((turnId) => {
          if (run && turnId) attachSelectionPromptTurn(run, turnId);
          else if (run) finishSelectionPrompt(run);
        }).catch(() => {
          if (run) finishSelectionPrompt(run);
        });
      }}
      onSteer={(parts) => {
        followTimelineEnd();
        handViewBack();
        if (variant !== "floating") letGoOfCard();
        const run = variant === "floating" ? beginSelectionPrompt(chrome.threadId) : null;
        const turnId = chrome.session.state().view.turns.find((turn) => turn.status === "inProgress")?.turnId;
        void chrome.steer(parts).then(() => {
          if (run && turnId) attachSelectionPromptTurn(run, turnId);
          else if (run) finishSelectionPrompt(run);
        }).catch(() => {
          if (run) finishSelectionPrompt(run);
        });
      }}
      focusRequest={exploring ? picked : null}
      onStop={() => void chrome.stop()}
      onLogin={() => agent.login("chatgpt", selectedProviderId)}
      onRefreshProvider={agent.refreshProvider}
      onConnectProvider={(provider) => agent.login("chatgpt", provider)}
      auth={{
        authenticated: composerIsSignedIn({
          authenticated: selectedProviderReady || agent.hosted,
          rehearsal: Boolean(agent.rehearsalName || agent.settings.rehearsal),
        }),
        authMethod: agent.auth.authMethod,
        partnerLabel: selectedProvider?.installed ? selectedProvider.label : undefined,
        connecting: agent.auth.connection === "connecting",
      }}
      rehearsal={Boolean(agent.rehearsalName || agent.settings.rehearsal)}
      selectionId={exploring && decorationLabel ? picked?.elementId : undefined}
      selectionCount={exploring && decorationLabel ? 1 : selection.length}
      selectionLabel={(exploring && decorationLabel) || selectionLabel}
      variant={variant}
      lockedProvider={lockedProvider}
      preserveSelectedModel={preserveSelectedModel}
    />
  );
});

/** After the composer has finished sending, so it is not taken away mid-send. */
function letGoOfCard() {
  const picked = useExploreStore.getState().picked;
  if (!picked || useEditorStore.getState().viewMode !== "explore") return;
  queueMicrotask(() => {
    if (useExploreStore.getState().picked === picked) pickInWalkthrough(null);
  });
}

function selectionLabelFor(
  elements: Record<string, { kind: string }>,
  ids: string[],
): string {
  if (ids.length === 0) return "";
  const kinds = new Map<string, number>();
  for (const id of ids) {
    const el = elements[id];
    const label = el ? kindLabel(el.kind) : "item";
    kinds.set(label, (kinds.get(label) ?? 0) + 1);
  }
  return `${[...kinds.entries()]
    .map(([label, count]) => `${count} ${label}${count === 1 ? "" : "s"}`)
    .join(", ")} selected`;
}

function WalkthroughAskBridge({ onSend }: { onSend: (parts: UserInputPart[]) => void | Promise<string> }) {
  useEffect(() => {
    const onAsk = (event: Event) => {
      const text = (event as CustomEvent<{ text?: string }>).detail?.text?.trim();
      if (!text) return;
      void onSend([{ type: "text", text }]);
    };
    window.addEventListener(WALKTHROUGH_ASK_EVENT, onAsk);
    return () => window.removeEventListener(WALKTHROUGH_ASK_EVENT, onAsk);
  }, [onSend]);
  return null;
}

function SelectionPromptLifecycle() {
  const run = useSelectionChatStore((s) => s.run);
  const { threadId } = useAgentChrome();
  useEffect(() => {
    if (!run) return;
    if (run.threadId !== threadId || run.houseId !== useEditorStore.getState().model.id) {
      finishSelectionPrompt(run);
      return;
    }
    const turnId = run.turnId;
    const check = () => {
      const editor = useEditorStore.getState();
      if (editor.model.id !== run.houseId || (turnId && !editor.agentTurns[turnId]?.open)) {
        finishSelectionPrompt(run);
      }
    };
    const unsubscribe = useEditorStore.subscribe(check);
    check();
    return unsubscribe;
  }, [run, threadId]);
  return null;
}
