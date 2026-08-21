/**
 * ═══════════════════════════════════════════════════════════════════════════
 * THE VIEW-MODEL CONTRACT — this file is the whole seam.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Everything the dashboard renders comes from `DashboardSnapshot`, and every
 * action it can take goes through `DashboardSource`. Nothing in `src/views`,
 * `src/components` or `src/state` imports a fixture or a fetch call directly.
 *
 * To go live, edit exactly one file — `src/data/source.ts` — and point it at a
 * real implementation of `DashboardSource`. `src/data/http-source.ts` is that
 * implementation for a REST/SSE control-plane; `src/data/fixture-source.ts` is
 * the in-browser simulation used until the backend exists.
 *
 * These shapes intentionally MIRROR (rather than import) the runtime contracts
 * in `@aetheria/shared`, `@aetheria/kernel`, `@aetheria/strategy` and
 * `@aetheria/data`. The web app stays dependency-free of the workspace so it
 * can be built and deployed on its own, and so bigints/Buffers never leak into
 * a browser bundle. Source of truth for each block is named in its comment.
 *
 * MONEY RULE: token quantities are never `number`. They are base-unit integers
 * carried as decimal strings (the same way `JournalEvent` serializes bigints),
 * paired with `decimals`. Only USD estimates — which are already lossy — are
 * `number`. See `src/lib/format.ts` for the display helpers.
 */

// ── money ───────────────────────────────────────────────────────────────────

/** A token quantity. `base` is a base-unit integer as a decimal string. */
export interface Amount {
  readonly mint: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly base: string;
}

/** Which spend-cap ledger an input leg is denominated in. Mirrors kernel `QuoteBucket`. */
export type QuoteBucket = 'sol' | 'usdc';

// ── system state ────────────────────────────────────────────────────────────

/** Mirrors `MintProvenance` in @aetheria/shared. */
export type Provenance = 'user' | 'watchlist' | 'untrusted';

/** Mirrors `TradeState` in @aetheria/shared. `expired` is terminal. */
export type TradeState = 'reserved' | 'sent' | 'confirmed' | 'expired' | 'errored' | 'rejected';

/** Mirrors `GuardCode` in @aetheria/shared/errors.ts. */
export type GuardCode =
  | 'EXECUTION_DISABLED'
  | 'KILL_SWITCH'
  | 'INVALID_INTENT'
  | 'MINT_NOT_PINNED'
  | 'MINT_DENIED'
  | 'TOKEN2022_UNSUPPORTED'
  | 'CAP_EXCEEDED'
  | 'INSUFFICIENT_BALANCE'
  | 'SLIPPAGE_EXCEEDED'
  | 'PRIORITY_FEE_EXCEEDED'
  | 'PRIORITY_FEE_INVALID'
  | 'SIMULATION_FAILED'
  | 'MIN_OUT_MISMATCH'
  | 'DUPLICATE_INTENT'
  | 'BROADCAST_FAILED'
  | 'CONFIRM_TIMEOUT'
  | 'SETTLE_SHORTFALL';

/** What the agent loop is doing right now. Display-only; the kernel is the authority. */
export type AgentPhase =
  | 'idle'
  | 'observing'
  | 'proposing'
  | 'awaiting_approval'
  | 'executing'
  | 'settling'
  | 'halted';

export interface ReconcilerState {
  readonly running: boolean;
  readonly lastSweepAt: number;
  /** Trades still in `reserved` or `sent` — the reconciler owns their lifecycle. */
  readonly pending: number;
  readonly blockHeight: number;
  readonly slot: number;
}

export interface SystemState {
  /** Master arm. False = dry-run; the kernel refuses to move value. */
  readonly executionEnabled: boolean;
  /** Hard stop. True = every value-moving action is refused. */
  readonly killSwitch: boolean;
  readonly agentPhase: AgentPhase;
  readonly maxSlippageBps: number;
  readonly priorityFeeMaxLamports: string;
  readonly priorityFeeMaxBps: number;
  readonly allowToken2022: boolean;
  readonly mintAllowlistSize: number | null;
  readonly mintDenylistSize: number;
  readonly network: string;
  readonly rpcLabel: string;
  readonly modelLabel: string;
  readonly bootedAt: number;
  readonly lastHeartbeatAt: number;
  readonly reconciler: ReconcilerState;
}

// ── wallet & holdings ───────────────────────────────────────────────────────

export interface Holding {
  readonly amount: Amount;
  readonly usd: number;
  readonly costUsd: number | null;
  readonly pnlPct: number | null;
  readonly provenance: Provenance;
  readonly token2022: boolean;
}

export interface WalletView {
  readonly address: string;
  readonly label: string;
  readonly totalUsd: number;
  readonly change24hPct: number;
  readonly holdings: readonly Holding[];
}

// ── spend caps (input-leg denominated — the thing the kernel actually enforces) ──

export type CapWindow = 'perTrade' | 'perHour' | 'perDay';

export interface CapMeter {
  readonly window: CapWindow;
  /** base units, decimal string */
  readonly cap: string;
  readonly used: string;
  /** epoch ms when the rolling window rolls over; null for perTrade. */
  readonly resetsAt: number | null;
}

export interface CapLedger {
  readonly bucket: QuoteBucket;
  readonly symbol: string;
  readonly decimals: number;
  readonly meters: readonly CapMeter[];
}

// ── positions ───────────────────────────────────────────────────────────────

export interface PerpPosition {
  readonly id: string;
  readonly venue: string;
  readonly market: string;
  readonly side: 'long' | 'short';
  readonly sizeUsd: number;
  readonly entryPrice: number;
  readonly markPrice: number;
  readonly leverage: number;
  readonly liquidationPrice: number;
  /** How far mark can move against you before liquidation, as a % of mark. */
  readonly liquidationDistancePct: number;
  readonly marginUsd: number;
  readonly unrealizedUsd: number;
  /** Signed hourly funding in bps. Negative = you are being paid. */
  readonly fundingRateBps1h: number;
  readonly fundingPaidUsd: number;
  readonly openedAt: number;
}

export interface DlmmPosition {
  readonly id: string;
  readonly pool: string;
  readonly venue: string;
  readonly binStep: number;
  readonly lowerBinId: number;
  readonly upperBinId: number;
  readonly activeBinId: number;
  /** False when the active bin has drifted outside [lower, upper] — position is idle. */
  readonly inRange: boolean;
  readonly lowerPrice: number;
  readonly upperPrice: number;
  readonly currentPrice: number;
  readonly liquidityUsd: number;
  readonly feesEarnedUsd: number;
  readonly feesUnclaimed: readonly Amount[];
  readonly openedAt: number;
}

export interface PositionsView {
  readonly spot: readonly Holding[];
  readonly perps: readonly PerpPosition[];
  readonly dlmm: readonly DlmmPosition[];
  readonly totalExposureUsd: number;
  readonly openRiskUsd: number;
}

// ── approvals: the pending-intent queue ─────────────────────────────────────

/**
 * Mirrors `IntentKind` in @aetheria/shared plus `PerpIntentKind` in
 * @aetheria/perps and the LP drafts in @aetheria/pools.
 */
export type IntentKind =
  | 'swap'
  | 'perp_open'
  | 'perp_increase'
  | 'perp_reduce'
  | 'perp_close'
  | 'lp_add'
  | 'lp_remove';

/** The decoded intent, exactly as the kernel re-read it — never as the model described it. */
export interface IntentView {
  readonly kind: IntentKind;
  readonly summary: string;
  /** What LEAVES the wallet — the leg every cap is denominated in. */
  readonly input: Amount;
  /** Expected out. */
  readonly output: Amount;
  /** Worst case the route guarantees (otherAmountThreshold). */
  readonly minOut: Amount;
  readonly inputProvenance: Provenance;
  readonly outputProvenance: Provenance;
  readonly routeLabel: string;
  readonly priceImpactPct: number;
  readonly slippageBps: number;
  readonly priorityFeeLamports: string;
  readonly landMode: 'jupiter-ultra' | 'self-rpc';
  /** Digest of the serialized unsigned tx — what an approval actually binds to. */
  readonly unsignedTxDigest: string;
  readonly unsignedTxBytes: number;
  readonly recentBlockhash: string;
  /** Extra decoded legs for non-swap intents (perp/LP), as label/value rows. */
  readonly legs: readonly (readonly [string, string])[];
}

export interface GuardCheck {
  readonly code: GuardCode;
  readonly label: string;
  readonly status: 'pass' | 'fail' | 'skipped';
  readonly detail: string;
  /** Numeric evidence, pre-formatted for display. */
  readonly observed: string | null;
  readonly limit: string | null;
}

export interface CapCheck {
  readonly window: CapWindow;
  readonly bucket: QuoteBucket;
  readonly symbol: string;
  readonly decimals: number;
  readonly cap: string;
  readonly used: string;
  /** used + this intent's input leg. */
  readonly would: string;
  readonly ok: boolean;
}

export interface SimulationView {
  readonly ok: boolean;
  readonly unitsConsumed: number | null;
  readonly atSlot: number | null;
  readonly logs: readonly string[];
}

export interface ExpiryView {
  readonly lastValidBlockHeight: number;
  readonly currentBlockHeight: number;
  /** Wall-clock estimate for the blockhash dying. After this the intent is terminal. */
  readonly expiresAt: number;
}

export interface PendingApproval {
  readonly id: string;
  readonly tradeId: string;
  readonly idempotencyKey: string;
  readonly receivedAt: number;
  /** Tool that built the intent, e.g. `swap_jupiter`. */
  readonly source: string;
  /** What the model said it wanted. Untrusted narration — never a safety input. */
  readonly rationale: string;
  readonly modelLabel: string;
  readonly intent: IntentView;
  readonly guards: readonly GuardCheck[];
  readonly capChecks: readonly CapCheck[];
  readonly simulation: SimulationView;
  readonly expiry: ExpiryView;
  /** `blocked` = at least one guard failed; approval is impossible, not just discouraged. */
  readonly verdict: 'clear' | 'blocked';
}

// ── activity ────────────────────────────────────────────────────────────────

/** Mirrors `JournalEventType` in @aetheria/shared/events.ts, plus reconciler sweeps. */
export type ActivityKind =
  | 'intent.received'
  | 'guard.rejected'
  | 'trade.reserved'
  | 'trade.simulated'
  | 'trade.signed'
  | 'trade.sent'
  | 'trade.confirmed'
  | 'trade.failed'
  | 'trade.dryrun'
  | 'reconciler.sweep';

export interface ActivityEntry {
  readonly id: string;
  readonly at: number;
  readonly kind: ActivityKind;
  readonly tradeId: string | null;
  readonly level: 'info' | 'pass' | 'warn' | 'fail';
  readonly text: string;
  readonly signature: string | null;
  readonly fields: readonly (readonly [string, string])[];
}

export interface InflightTrade {
  readonly id: string;
  readonly state: TradeState;
  readonly signature: string | null;
  readonly summary: string;
  readonly since: number;
  /** Blocks left before the blockhash expires. Negative = already dead. */
  readonly blockHeadroom: number;
}

// ── strategies ──────────────────────────────────────────────────────────────

/** Mirrors `StrategyKind` / `StrategyStatus` in @aetheria/strategy. */
export type StrategyKind = 'dca' | 'twap' | 'trailing_stop' | 'take_profit';
export type StrategyStatus = 'active' | 'paused' | 'done' | 'errored';

export interface StrategyView {
  readonly id: string;
  readonly kind: StrategyKind;
  readonly label: string;
  readonly status: StrategyStatus;
  readonly params: readonly (readonly [string, string])[];
  readonly nextRunAt: number | null;
  readonly lastRunAt: number | null;
  readonly createdAt: number;
  readonly runs: number;
  readonly errors: number;
  readonly lastError: string | null;
  /** Slice progress for DCA/TWAP; null for reactive strategies. */
  readonly progress: { readonly done: number; readonly total: number } | null;
  /** Trigger state for trailing-stop / take-profit. */
  readonly trigger: {
    readonly label: string;
    readonly current: number;
    readonly target: number;
    readonly distancePct: number;
  } | null;
  readonly budget: { readonly spent: string; readonly cap: string; readonly symbol: string; readonly decimals: number } | null;
}

// ── signals: the pump.fun tape + rug heat ───────────────────────────────────

/** Mirrors `TapeTrade` in @aetheria/data. */
export interface TapeRow {
  readonly id: string;
  readonly ts: number;
  readonly mint: string;
  readonly symbol: string;
  readonly isBuy: boolean;
  readonly solAmount: number;
  readonly trader: string;
  readonly priceSol: number | null;
}

/** Mirrors `TokenSignals` + `RugHeat` in @aetheria/data. */
export interface TokenSignalView {
  readonly mint: string;
  readonly symbol: string;
  readonly name: string;
  readonly trades: number;
  readonly buys: number;
  readonly sells: number;
  readonly netSolFlow: number;
  readonly volumeSol: number;
  readonly uniqueBuyers: number;
  readonly uniqueSellers: number;
  readonly buyPressurePct: number;
  readonly volumeWeightedBuyPressurePct: number;
  readonly largestTradeSol: number;
  readonly priceChangePct: number | null;
  readonly rugHeat: { readonly score: number; readonly reasons: readonly string[] };
  readonly watched: boolean;
}

export interface SignalsView {
  readonly windowMs: number;
  readonly feedLabel: string;
  readonly connected: boolean;
  readonly tape: readonly TapeRow[];
  readonly tokens: readonly TokenSignalView[];
}

// ── the snapshot ────────────────────────────────────────────────────────────

export interface DashboardSnapshot {
  readonly generatedAt: number;
  readonly system: SystemState;
  readonly wallet: WalletView;
  readonly caps: readonly CapLedger[];
  readonly positions: PositionsView;
  readonly approvals: readonly PendingApproval[];
  readonly activity: readonly ActivityEntry[];
  readonly inflight: readonly InflightTrade[];
  readonly strategies: readonly StrategyView[];
  readonly signals: SignalsView;
}

// ── the port ────────────────────────────────────────────────────────────────

export type ApprovalDecision = 'approve' | 'reject';

export interface DecisionResult {
  readonly ok: boolean;
  readonly tradeId: string;
  readonly message: string;
}

/**
 * The single port the UI talks to. Implement this against the real control
 * plane and swap it in `src/data/source.ts` — that is the entire integration.
 *
 * `subscribe` is push-based so a live implementation can back it with SSE or a
 * WebSocket without any change above this line. Implementations must call the
 * listener with a full snapshot; the UI does not merge partials.
 */
export interface DashboardSource {
  /** Short id shown in the status strip, e.g. `fixture` / `http`. */
  readonly id: string;
  /** Human label for the connection, e.g. `SIMULATED` or the API origin. */
  readonly label: string;
  /** True when this source is a simulation and the UI should say so loudly. */
  readonly simulated: boolean;

  /** Current snapshot. Called once on mount. */
  getSnapshot(): Promise<DashboardSnapshot>;
  /** Push updates. Returns an unsubscribe. */
  subscribe(listener: (snapshot: DashboardSnapshot) => void): () => void;

  /** Approve or reject one pending intent. Binds one operator to one exact tx. */
  decide(approvalId: string, decision: ApprovalDecision): Promise<DecisionResult>;
  /** Engage / release the hard stop. */
  setKillSwitch(engaged: boolean): Promise<void>;
  /** Arm / disarm execution (dry-run toggle). */
  setExecutionEnabled(enabled: boolean): Promise<void>;
  /** Pause / resume a strategy runner. */
  setStrategyStatus(strategyId: string, status: StrategyStatus): Promise<void>;
}
