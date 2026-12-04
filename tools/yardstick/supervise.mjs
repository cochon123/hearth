import { spawn } from "node:child_process";
const grace = Number(process.env.YARDSTICK_STOP_GRACE_MS || 3000);
const child = spawn(process.argv[2], process.argv.slice(3), {
  detached: true,
  stdio: "inherit",
});
process.send?.({ pid: child.pid });
let stopping = false;
child.once("error", () => {
  if (!stopping) process.exit(1);
});
child.once("exit", (code) => {
  if (!stopping) process.exit(code ?? 1);
});
function groupAlive(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function untilGone(pid, deadline) {
  while (groupAlive(pid) && Date.now() < deadline) await wait(50);
  return !groupAlive(pid);
}
async function stop() {
  if (stopping) return;
  stopping = true;
  const pid = child.pid;
  if (pid) {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      /* already stopped */
    }
    const gone = await untilGone(pid, Date.now() + grace);
    if (!gone) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        /* already stopped */
      }
      await untilGone(pid, Date.now() + 2000);
    }
  }
  process.exit(0);
}
process.on("disconnect", () => void stop());
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
