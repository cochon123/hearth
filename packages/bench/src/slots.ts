/**
 * Machine-wide cap on live harness runs. Every live scenario starts its own
 * Codex app-server, and this machine is short on memory, so concurrent bench
 * processes (several agents at once) share a small pool of lock files.
 */
import { mkdirSync, openSync, closeSync, readFileSync, unlinkSync, writeSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"

const DIR = path.join(os.tmpdir(), "hearth-bench-slots")
const held = new Set<string>()
process.on("exit", () => {
  for (const file of held) try { unlinkSync(file) } catch { /* already gone */ }
})

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function tryTake(file: string): boolean {
  try {
    const fd = openSync(file, "wx")
    writeSync(fd, String(process.pid))
    closeSync(fd)
    return true
  } catch {
    try {
      const pid = Number(readFileSync(file, "utf8"))
      // A just-created lock may not have its PID written yet.
      if ((!pid || !alive(pid)) && Date.now() - statSync(file).mtimeMs > 30_000) unlinkSync(file)
    } catch {
      // Another process is replacing it.
    }
    return false
  }
}

/** Wait for a free slot; returns its release function. */
export async function acquireSlot(slots = 3): Promise<() => void> {
  slots = Math.min(3, Math.max(1, Math.floor(slots)))
  mkdirSync(DIR, { recursive: true })
  for (;;) {
    for (let i = 0; i < slots; i += 1) {
      const slotFile = path.join(DIR, `slot-${i}.lock`)
      if (tryTake(slotFile)) {
        held.add(slotFile)
        let released = false
        return () => {
          if (released) return
          released = true
          held.delete(slotFile)
          try { unlinkSync(slotFile) } catch { /* already gone */ }
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000))
  }
}
