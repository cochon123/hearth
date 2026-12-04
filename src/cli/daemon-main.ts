import { HEARTH_DAEMON_PORT } from "@/ai/daemon";
import { startLocalDaemon } from "./local-daemon";

const port = Number(process.env.HEARTH_DAEMON_PORT || HEARTH_DAEMON_PORT);
if (!Number.isFinite(port) || port <= 0) {
  process.stderr.write("Invalid HEARTH_DAEMON_PORT\n");
  process.exit(1);
}

startLocalDaemon(port);
