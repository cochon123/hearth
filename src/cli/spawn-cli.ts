import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";

export function resolveExecutable(
  bin: string,
  pathEnv = process.env.PATH ?? "",
  extraDirs: readonly string[] = [],
): string | undefined {
  const mode = process.platform === "win32" ? fs.constants.F_OK : fs.constants.X_OK;
  if (path.isAbsolute(bin)) {
    try {
      const stat = fs.statSync(bin);
      if (!stat.isFile()) return undefined;
      fs.accessSync(bin, mode);
      return path.resolve(bin);
    } catch {
      return undefined;
    }
  }
  const dirs = [
    ...extraDirs,
    ...pathEnv.split(path.delimiter),
  ].filter(Boolean);
  const extras =
    process.platform === "win32"
      ? [".exe", ".cmd", ".bat", ""]
      : ["", ".exe"];
  for (const dir of dirs) {
    for (const extra of extras) {
      const full = path.join(dir, bin + extra);
      try {
        const stat = fs.statSync(full);
        if (!stat.isFile()) continue;
        fs.accessSync(full, mode);
        return path.resolve(full);
      } catch {
        /* keep looking */
      }
    }
  }
  return undefined;
}

const processGroups = new WeakSet<ChildProcess>();

export function spawnArgv(
  command: string,
  args: readonly string[],
  options: SpawnOptions = {},
): ChildProcess {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(command)) {
    const comspec = process.env.ComSpec || path.join(process.env.SystemRoot || "C:\\Windows", "System32", "cmd.exe");
    return spawn(
      comspec,
      ["/d", "/s", "/c", command, ...args],
      {
        ...options,
        shell: false,
        windowsHide: true,
        windowsVerbatimArguments: false,
      },
    );
  }
  const child = spawn(command, [...args], { ...options, shell: false });
  if (options.detached && process.platform !== "win32") processGroups.add(child);
  return child;
}

export function killProcessTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
      shell: false,
      windowsHide: true,
      stdio: "ignore",
    }).on("error", () => { /* process already gone or taskkill unavailable */ });
    return;
  }
  const target = processGroups.has(child) ? -child.pid : child.pid;
  try {
    process.kill(target, "SIGTERM");
  } catch {
    /* already gone */
  }
  setTimeout(() => {
    try {
      if (processGroups.has(child) || (child.exitCode === null && child.signalCode === null)) process.kill(target, "SIGKILL");
    } catch {
      /* already gone */
    }
  }, 1500).unref?.();
}

export function homeLocalBin(): string[] {
  const home = os.homedir();
  return [
    path.join(home, ".codex", "packages", "standalone", "current", "bin"),
    path.join(home, ".local", "bin"),
    path.join(home, "bin"),
    // Grok Build's installer puts `grok` here and adds it to the shell's PATH only, which an app opened from the desktop does not read.
    path.join(home, ".grok", "bin"),
  ];
}
