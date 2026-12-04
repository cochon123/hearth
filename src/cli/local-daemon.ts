import { languageToolsOffered } from "@/agent/tools/language";
import path from "node:path";
import { hearthStateDir } from "@/agent/host/codex-home";
import { LibraryStorage } from "@/desktop/library-storage";
import { HouseService } from "@/service/house-service";
import { TurnRunner } from "@/service/turns";
import { FileTurnStore } from "@/service/hosts/turn-files";
import { FileMoveInbox } from "@/service/hosts/move-files";
import { listenDaemon } from "./serve";

export function startLocalDaemon(port: number) {
  const state = hearthStateDir();
  const houses = new HouseService({
    storage: new LibraryStorage(path.join(state, "library")),
    host: "daemon",
    moveInbox: new FileMoveInbox(path.join(state, "incoming-houses")),
    capabilities: { snapshots: true },
    turns: (host) => new TurnRunner(host, { language: languageToolsOffered() }),
    turnStore: new FileTurnStore(path.join(state, "turns")),
  });
  const daemon = listenDaemon({
    houses,
    port,
    token: process.env.HEARTH_DAEMON_TOKEN,
    silent: process.env.HEARTH_DAEMON_SILENT === "1",
    persistSession: process.env.HEARTH_DAEMON_PERSIST !== "0",
  });
  const shutdown = () => {
    void houses.flush().finally(() => daemon.server.close(() => process.exit(0)));
    setTimeout(() => process.exit(0), 4000).unref();
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  return daemon;
}
