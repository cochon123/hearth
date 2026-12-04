import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchCodexLogin, runCodexLoginStatus } from "./codex";
const dirs: string[] = [];
const controllers: AbortController[] = [];
afterEach(() => {
  controllers.splice(0).forEach(c => c.abort());
  dirs.splice(0).forEach(d => fs.rmSync(d, { recursive: true, force: true }));
});
function fake(body: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-lifecycle-"));
  dirs.push(dir);
  const bin = path.join(dir, "codex");
  fs.writeFileSync(bin, `#!${process.execPath}\n${body}`, { mode: 0o755 });
  return { bin, cwd: dir, env: { PATH: process.env.PATH, NODE_ENV: "test" as const, HOME: dir, CODEX_HOME: dir } };
}
it.skipIf(process.platform === "win32")("cancels a login child after its preview returned", async () => {
  const input = fake('console.log(process.pid); setInterval(() => {}, 1000);');
  const controller = new AbortController(); controllers.push(controller);
  const result = await launchCodexLogin(input.bin, { ...input, signal: controller.signal, previewMs: 300 });
  const pid = Number(result.output);
  expect(pid).toBeGreaterThan(0);
  controller.abort();
  await expect.poll(() => { try { process.kill(pid, 0); return false; } catch { return true; } }).toBe(true);
});
it.skipIf(process.platform === "win32")("bounds status output and rejects timeouts", async () => {
  const noisy = fake('process.stdout.write("x".repeat(3 * 1024 * 1024));');
  await expect(runCodexLoginStatus(noisy.bin, noisy)).rejects.toMatchObject({ code: "too-large" });
  const slow = fake('setInterval(() => {}, 1000);');
  await expect(runCodexLoginStatus(slow.bin, { ...slow, timeoutMs: 100 })).rejects.toMatchObject({ code: "timeout" });
});
it.skipIf(process.platform === "win32")("reports login failure without starting a real login", async () => {
  const input = fake('console.error("synthetic failure"); process.exit(3);');
  await expect(launchCodexLogin(input.bin, input)).resolves.toMatchObject({ earlyError: "synthetic failure" });
});
