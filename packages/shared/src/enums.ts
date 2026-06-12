export const CAPABILITIES = ['read', 'sign', 'spend', 'network', 'read_state', 'write_state'] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const TOOL_CATEGORIES = [
  'data',
  'swap',
  'perps',
  'lending',
  'lp',
  'launchpad',
  'staking',
  'nft',
  'wallet',
  'notify',
] as const;
export type ToolCategory = (typeof TOOL_CATEGORIES)[number];

/**
 * Trade lifecycle. The reconciler is the single writer of these transitions.
 *   reserved → sent → (confirmed | expired | errored)
 *   reserved → rejected            (a guard refused before broadcast)
 * `expired` is TERMINAL — the kernel never re-signs the same intent under a new
 * blockhash (that is how you double-spend).
 */
export const TRADE_STATES = ['reserved', 'sent', 'confirmed', 'expired', 'errored', 'rejected'] as const;
export type TradeState = (typeof TRADE_STATES)[number];

export type IntentKind = 'swap';

/** How a built transaction is landed on-chain. */
export type LandMode = 'jupiter-ultra' | 'self-rpc';

/**
 * Where a mint in an intent came from. Only `user` / `watchlist` are pinned
 * deterministically; `untrusted` (model- or metadata-sourced) requires an
 * explicit user confirmation before the kernel will execute.
 */
export type MintProvenance = 'user' | 'watchlist' | 'untrusted';
