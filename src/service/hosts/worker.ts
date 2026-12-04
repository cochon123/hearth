/**
 * The house service as a SharedWorker: the host a browser studio uses when no daemon is paired. The worker is the service (it owns the houses and writes them to IndexedDB), and every tab is a
 * replica of it, so two tabs on one house are two subscribers of one authority. A browser with no SharedWorker runs it as a dedicated worker (one tab), and a page that can run neither holds the
 * service itself (`connect.ts`).
 */
import { confirmBrowserMove } from "../client";
import { HouseService } from "../house-service";
import type { AgentEvent } from "@hearth/ai-loop";
import type { ServiceMessage } from "../protocol";
import { IdbTurnStore } from "./idb-turns";
import { LazyTurnPort } from "../turn-port";
import { IdbStorage } from "./idb-storage";

// (written as soon as an entry arrives: a worker can be stopped the moment its last tab closes, so there is no delay to lose)
const service = new HouseService({
  storage: new IdbStorage(),
  host: "browser",
  browserMoves: true,
  confirmMove: confirmBrowserMove,
  saveDelayMs: 0,
  turns: (host) => new LazyTurnPort(host, async () => {
    const { TurnRunner } = await import("../turns");
    return (inner) => new TurnRunner(inner);
  }),
  turnStore: new IdbTurnStore("hearth-practice-turns"),
});

interface Port {
  postMessage(message: ServiceMessage): void;
  onmessage: ((event: MessageEvent) => void) | null;
  start?(): void;
}

let practice: Promise<import("./worker-practice").WorkerPractice> | undefined;

function serve(port: Port): void {
  const link = service.attach((message) => port.postMessage(message));
  const hear = (event: AgentEvent) => port.postMessage({ kind: "event", event: { type: "practice.event", event } });
  port.onmessage = ({ data }) => {
    const message = data as ServiceMessage;
    if (message.kind !== "request" || !message.op.startsWith("practice.")) {
      link.receive(message);
      return;
    }
    practice ??= import("./worker-practice").then(({ WorkerPractice }) => new WorkerPractice(service));
    void practice.then(async (host) => {
      if (message.op === "practice.connect") host.connect(hear);
      else if (message.op === "practice.disconnect") host.disconnect(hear);
      else if (message.op === "practice.send") await host.command((message.args as { command: unknown }).command, hear);
      port.postMessage({ kind: "reply", id: message.id, ok: true, value: true });
    }).catch((error: unknown) => port.postMessage({
      kind: "reply", id: message.id, ok: false,
      message: error instanceof Error ? error.message : "Practice could not finish the request.",
    }));
  };
  port.start?.();
}

const scope = self as unknown as { onconnect?: (event: MessageEvent & { ports: Port[] }) => void } & Port;
if ("SharedWorkerGlobalScope" in self) scope.onconnect = (event) => serve(event.ports[0]!);
else serve(scope);
