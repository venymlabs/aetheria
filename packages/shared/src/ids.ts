import { randomUUID, randomBytes } from 'node:crypto';

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

export function newTradeId(): string {
  return newId('trd');
}

export function newRunId(): string {
  return newId('run');
}

export function newReservationId(): string {
  return newId('rsv');
}

/**
 * A server-generated, high-entropy idempotency key.
 *
 * NEVER derive this from client-controllable input (a Telegram message id is
 * predictable; deriving from it lets an attacker pre-register a key to block or
 * replay a trade). This is the only sanctioned way to mint an idempotency key.
 */
export function newIdempotencyKey(): string {
  return `idem_${randomBytes(24).toString('base64url')}`;
}
