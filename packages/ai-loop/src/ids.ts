/**
 * Ids. Every id on the wire is minted by the app (the window mints thread and turn ids); a provider's own ids are kept
 * apart, as `ProviderRef`s, and never stand in for an app id.
 */
import type { ProviderId } from "./provider";

export type ThreadId = string; // `th_<ulid>`
export type TurnId = string; // `tu_<ulid>`
export type ItemId = string; // the provider's item id, passed through: an item has no app id of its own
export type CallId = string;

/** A provider's own handle on a conversation or a turn: what it needs to resume the conversation, and nothing the app depends on. */
export interface ProviderRef {
  provider: ProviderId;
  id: string;
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function encodeCrockford(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD[(value >> bits) & 31];
    }
  }
  if (bits > 0) out += CROCKFORD[(value << (5 - bits)) & 31];
  return out;
}

/** Crockford ULID (26 chars). Time-sortable, no extra dependency. */
export function ulid(now = Date.now()): string {
  const time = new Uint8Array(6);
  let t = now;
  for (let i = 5; i >= 0; i--) {
    time[i] = t & 0xff;
    t = Math.floor(t / 256);
  }
  const rand = new Uint8Array(10);
  crypto.getRandomValues(rand);
  const bytes = new Uint8Array(16);
  bytes.set(time, 0);
  bytes.set(rand, 6);
  return encodeCrockford(bytes).slice(0, 26);
}

export function newThreadId(): ThreadId {
  return `th_${ulid()}`;
}

export function newTurnId(): TurnId {
  return `tu_${ulid()}`;
}
