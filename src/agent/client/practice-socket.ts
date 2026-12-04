import { getHouseLink } from "@/editor/house-link";
import type { AgentSocket } from "./agent-client";
import type { WireFromClient } from "@/agent/contracts";

/** This address selects a local message channel. It is never opened as a WebSocket. */
export const PRACTICE_ADDRESS = "ws://practice.invalid/";

export function practiceSocket(): AgentSocket {
  const link = getHouseLink();
  let seq = 0;
  const socket: AgentSocket = {
    readyState: 0,
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send(data) {
      const { command } = JSON.parse(data) as WireFromClient;
      void link.request("practice.send", { command }).catch((error: unknown) => {
        if (socket.readyState !== 1) return;
        const detail = error instanceof Error ? error.message : "The practice request could not finish.";
        const address = "threadId" in command ? { threadId: command.threadId } : {};
        socket.onmessage?.({ data: JSON.stringify({ seq: ++seq, event: { type: "error", ...address, message: detail, willRetry: false } }) });
      });
    },
    close() {
      if (socket.readyState === 3) return;
      socket.readyState = 3;
      offEvent();
      offStatus();
      globalThis.removeEventListener?.("pagehide", hide);
      void link.request("practice.disconnect", {}).catch(() => undefined);
      socket.onclose?.();
    },
  };
  const offEvent = link.onEvent((message) => {
    if (socket.readyState === 1 && message.type === "practice.event") {
      socket.onmessage?.({ data: JSON.stringify({ seq: ++seq, event: message.event }) });
    }
  });
  const offStatus = link.onStatus((up) => { if (!up) socket.close(); });
  const hide = () => socket.close();
  globalThis.addEventListener?.("pagehide", hide, { once: true });
  void link.request("practice.connect", {}).then(() => {
    if (socket.readyState !== 0) return;
    socket.readyState = 1;
    socket.onopen?.();
  }, () => socket.close());
  return socket;
}
