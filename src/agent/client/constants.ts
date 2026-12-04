import { HEARTH_DAEMON_HOST, HEARTH_DAEMON_PORT } from "@/ai/daemon";

/** Default loopback agent socket. Token is appended as `?token=`. */
export const DEFAULT_AGENT_WS_BASE = `ws://${HEARTH_DAEMON_HOST}:${HEARTH_DAEMON_PORT}/agent`;

export const INITIAL_THREAD_USER_TURN_LIMIT = 10;
export const OLDER_THREAD_PAGE_USER_TURN_LIMIT = 20;

export const AGENT_BACKOFF_MS = [500, 1_000, 2_000, 4_000, 8_000, 16_000] as const;
export const AGENT_HEARTBEAT_MS = 25_000;
export const AGENT_FIRST_RESPONSE_TIMEOUT_MS = 30_000;

export const PAIR_QUERY_PARAM = "pair";
