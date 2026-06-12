import type { GuardCode } from './errors';

/**
 * The append-only journal event. Every turn, decision, tool I/O, and trade
 * lifecycle transition is one immutable row. bigints are serialized as strings.
 * Caps/cooldowns/PnL are derived by folding these (with snapshots for hot reads).
 */
export type JournalEvent =
  | { readonly type: 'intent.received'; readonly tradeId: string; readonly at: number; readonly idempotencyKey: string; readonly source: string; readonly summary: string }
  | { readonly type: 'guard.rejected'; readonly tradeId: string; readonly at: number; readonly code: GuardCode; readonly message: string }
  | { readonly type: 'trade.reserved'; readonly tradeId: string; readonly at: number; readonly bucket: string | null; readonly amount: string }
  | { readonly type: 'trade.simulated'; readonly tradeId: string; readonly at: number; readonly ok: boolean }
  | { readonly type: 'trade.signed'; readonly tradeId: string; readonly at: number; readonly signature: string }
  | { readonly type: 'trade.sent'; readonly tradeId: string; readonly at: number; readonly signature: string }
  | { readonly type: 'trade.confirmed'; readonly tradeId: string; readonly at: number; readonly signature: string; readonly inputDelta: string; readonly outputDelta: string; readonly effectiveSlippageBps: number }
  | { readonly type: 'trade.failed'; readonly tradeId: string; readonly at: number; readonly code: GuardCode; readonly message: string }
  | { readonly type: 'trade.dryrun'; readonly tradeId: string; readonly at: number; readonly summary: string };

export type JournalEventType = JournalEvent['type'];

export interface Journal {
  append(event: JournalEvent): void;
}
