"use client";

import { Profiler, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { MessagesTimeline } from "@/editor/chat/timeline/MessagesTimeline";
import type { TimelineRow } from "@/editor/chat/timeline/types";
import { fetchWorkloadHouse, runWorkloadBench } from "./workload-bench";
import { recordReactPerf } from "./react-probe";

declare global {
  interface Window {
    __HEARTH_PERF_DONE?: boolean;
    __HEARTH_PERF_RESULT?: unknown;
    __HEARTH_PERF_ERROR?: string;
    __HEARTH_PERF_STATUS?: string;
    __HEARTH_PERF_CHAT_UPDATE?: (text: string, streaming: boolean) => void;
  }
}

function historyRows(): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (let index = 0; index < 36; index += 1) {
    const turnId = `tu_perf_history_${index}`;
    rows.push({
      kind: "user",
      id: `user:${index}`,
      turnId,
      parts: [{ type: "text", text: `Please refine area ${index + 1} of the house.` }],
      atMs: 1_700_000_000_000 + index * 60_000,
    });
    rows.push({
      kind: "assistant",
      id: `assistant:${index}`,
      turnId,
      itemId: `item:${index}`,
      text: "I checked the room, its circulation, and the connected building systems.",
      streaming: false,
    });
  }
  rows.push({
    kind: "assistant",
    id: "assistant:live",
    turnId: "tu_perf_live",
    itemId: "item:live",
    text: "I’m checking the plan.",
    streaming: true,
  });
  return rows;
}

function SyntheticChat() {
  const base = useMemo(() => historyRows(), []);
  const [rows, setRows] = useState(base);
  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => {
    const findHost = () => setHost(document.querySelector("[data-hearth-messages-timeline]"));
    findHost();
    const observer = new MutationObserver(findHost);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!host) return;
    window.__HEARTH_PERF_CHAT_UPDATE = (text, streaming) => {
      setRows((current) => {
        const last = current[current.length - 1];
        if (!last || last.kind !== "assistant") return current;
        return [...current.slice(0, -1), { ...last, text, streaming }];
      });
    };
    return () => {
      delete window.__HEARTH_PERF_CHAT_UPDATE;
    };
  }, [host]);
  if (!host) return null;
  return createPortal(
    <div className="absolute inset-0 bg-background" data-hearth-perf-chat>
      <Profiler id="chat" onRender={(_id, _phase, duration) => recordReactPerf("chat", duration)}>
        <MessagesTimeline rows={rows} />
      </Profiler>
    </div>,
    host,
  );
}

export function WorkloadBenchRunner({ label = "workload" }: { label?: string }) {
  useEffect(() => {
    const ac = new AbortController();
    window.__HEARTH_PERF_DONE = false;
    window.__HEARTH_PERF_RESULT = undefined;
    window.__HEARTH_PERF_ERROR = undefined;
    window.__HEARTH_PERF_STATUS = "boot";
    void (async () => {
      try {
        const house = await fetchWorkloadHouse();
        const result = await runWorkloadBench(house, label, ac.signal);
        if (ac.signal.aborted) return;
        window.__HEARTH_PERF_RESULT = result;
        window.__HEARTH_PERF_STATUS = "done";
      } catch (error) {
        if (ac.signal.aborted) return;
        window.__HEARTH_PERF_ERROR = error instanceof Error ? error.message : String(error);
      } finally {
        if (!ac.signal.aborted) window.__HEARTH_PERF_DONE = true;
      }
    })();
    return () => ac.abort();
  }, [label]);

  return <SyntheticChat />;
}
