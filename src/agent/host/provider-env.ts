/**
 * The environment a design partner's program is started with: the machine's own, less what only Hearth's own processes may hold. The daemon's token opens the whole of Hearth's local service; a program that
 * is run for one request is given a grant for that request (`tool-grants.ts`) and nothing else, and must not find the daemon's token among its environment variables.
 */
const HEARTH_SECRETS = ["HEARTH_DAEMON_TOKEN", "HEARTH_MCP_TOKEN"] as const;

export function providerEnv(extra: NodeJS.ProcessEnv = {}, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, ...extra };
  for (const name of HEARTH_SECRETS) if (!(name in extra)) delete env[name];
  return env;
}
