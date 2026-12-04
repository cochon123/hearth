"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import { HearthLogo } from "@/editor/experience/HearthLogo";
import { Button } from "@/components/ui/button";
import { clearPersistedWorkspace } from "@/editor/persistence";
import { sharedCopyText } from "@/editor/house-copy";
import { useEditorStore } from "@/editor/store";
import { downloadText, slugName } from "@/export";
import { DesktopDragStrip } from "@/editor/shell/WindowControls";

export function StudioMessage({
  title,
  body,
  actions,
}: {
  title: string;
  body: string;
  actions: ReactNode;
}) {
  return (
    <div className="flex h-dvh items-center justify-center bg-background px-6">
      <DesktopDragStrip />
      <div className="grid max-w-md gap-4">
        <HearthLogo size={40} />
        <h1 className="font-heading text-2xl text-foreground">{title}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">{body}</p>
        <div className="flex flex-wrap gap-2">{actions}</div>
      </div>
    </div>
  );
}

function resetWorkspace() {
  void clearPersistedWorkspace().finally(() => {
    window.location.reload();
  });
}

function reloadWithConversation() {
  window.location.reload();
}

function exportCurrentJson() {
  try {
    const model = useEditorStore.getState().model;
    downloadText(`${slugName(model.name)}.hearth.json`, sharedCopyText(model), "application/json");
  } catch {
    /* model may be unreadable */
  }
}

export function RecoveryActions({
  onRetry,
  showExport = true,
}: {
  onRetry?: () => void;
  showExport?: boolean;
}) {
  return (
    <>
      {onRetry ? (
        <Button type="button" onClick={onRetry}>
          Try again
        </Button>
      ) : (
        <Button type="button" onClick={reloadWithConversation}>
          Reload Hearth
        </Button>
      )}
      {showExport ? (
        <Button type="button" variant="outline" onClick={exportCurrentJson}>
          Save a copy of this house
        </Button>
      ) : null}
      <Button type="button" variant="destructive" onClick={resetWorkspace}>
        Clear everything and start over
      </Button>
    </>
  );
}

interface BoundaryState {
  error: Error | null;
}

export class StudioErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Studio crashed", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const message = this.state.error.message || "An unexpected error stopped the studio.";
    const canExport = useEditorStore.getState().hydrated;
    return (
      <StudioMessage
        title="The studio hit an error"
        body={message}
        actions={
          <RecoveryActions
            showExport={canExport}
            onRetry={() => this.setState({ error: null })}
          />
        }
      />
    );
  }
}
