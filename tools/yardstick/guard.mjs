import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const git = promisify(execFile);
let job = { checkout: null, lock: null, root: null };
let done = false;
process.on("message", (message) => {
  if (message?.done) {
    done = true;
    process.exit(0);
  }
  job = { ...job, ...message };
  process.send?.({ ready: true });
});
async function clean() {
  if (done) process.exit(0);
  if (job.checkout) {
    if (job.root) {
      await git("git", ["worktree", "remove", "--force", job.checkout], {
        cwd: job.root,
      }).catch(() => {});
      await git("git", ["worktree", "prune"], { cwd: job.root }).catch(() => {});
    }
    await fs.rm(job.checkout, { recursive: true, force: true });
  }
  if (job.lock) await fs.rm(job.lock, { force: true });
  process.exit(0);
}
process.on("disconnect", () => void clean());
process.on("SIGTERM", () => void clean());
process.on("SIGINT", () => void clean());
