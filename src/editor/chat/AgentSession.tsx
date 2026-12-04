"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useAgent } from "@/agent/client/use-agent";
import {
  useThreadChrome,
  useThreadStream,
  type ThreadChromeResult,
  type ThreadStreamResult,
} from "@/agent/client/use-thread";

const ThreadChromeContext = createContext<ThreadChromeResult | null>(null);

export function AgentSessionProvider({ children }: { children: ReactNode }) {
  const agent = useAgent();
  const chrome = useThreadChrome(agent);
  const value = useMemo<ThreadChromeResult>(
    () => ({
      session: chrome.session,
      agent,
      threadId: chrome.threadId,
      running: chrome.running,
      stopping: chrome.stopping,
      blockingQuestion: chrome.blockingQuestion,
      hasEarlier: chrome.hasEarlier,
      threads: chrome.threads,
      title: chrome.title,
      discussionStarted: chrome.discussionStarted,
      threadModel: chrome.threadModel,
      threadEffort: chrome.threadEffort,
      send: chrome.send,
      steer: chrome.steer,
      stop: chrome.stop,
      answer: chrome.answer,
      revert: chrome.revert,
      retry: chrome.retry,
      loadEarlier: chrome.loadEarlier,
      newThread: chrome.newThread,
      selectThread: chrome.selectThread,
      renameThread: chrome.renameThread,
      deleteThread: chrome.deleteThread,
    }),
    [
      agent,
      chrome.session,
      chrome.threadId,
      chrome.running,
      chrome.stopping,
      chrome.blockingQuestion,
      chrome.hasEarlier,
      chrome.threads,
      chrome.title,
      chrome.discussionStarted,
      chrome.threadModel,
      chrome.threadEffort,
      chrome.send,
      chrome.steer,
      chrome.stop,
      chrome.answer,
      chrome.revert,
      chrome.retry,
      chrome.loadEarlier,
      chrome.newThread,
      chrome.selectThread,
      chrome.renameThread,
      chrome.deleteThread,
    ],
  );
  return <ThreadChromeContext.Provider value={value}>{children}</ThreadChromeContext.Provider>;
}

export function useAgentChrome(): ThreadChromeResult {
  const value = useContext(ThreadChromeContext);
  if (!value) {
    throw new Error("useAgentChrome must be used inside AgentSessionProvider");
  }
  return value;
}

/** For surfaces that also render outside the studio shell, such as Settings in tests. */
export function useOptionalAgentChrome(): ThreadChromeResult | null {
  return useContext(ThreadChromeContext);
}

export function useThreadView(): ThreadStreamResult {
  const chrome = useAgentChrome();
  return useThreadStream(chrome.session);
}
