import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

interface DaemonSessionFile {
  token: string;
  port: number;
  origins: string[];
  pid: number;
}

export function generateDaemonToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

function daemonSessionPath(): string {
  return path.join(os.homedir(), ".hearth", "daemon-session.json");
}

export function writeDaemonSession(session: Omit<DaemonSessionFile, "pid"> & { pid?: number }): void {
  const dir = path.dirname(daemonSessionPath());
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const body: DaemonSessionFile = {
    token: session.token,
    port: session.port,
    origins: session.origins,
    pid: session.pid ?? process.pid,
  };
  fs.writeFileSync(daemonSessionPath(), `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
}

export function readDaemonSession(): DaemonSessionFile | null {
  try {
    const raw = fs.readFileSync(daemonSessionPath(), "utf8");
    const parsed = JSON.parse(raw) as DaemonSessionFile;
    if (!parsed?.token || typeof parsed.port !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}
