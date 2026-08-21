import type { SpendCaps } from './policy';
import type { TokenHolding } from './services';

export interface WalletView {
  readonly address: string;
  readonly solLamports: bigint;
  readonly holdings: readonly TokenHolding[];
}

export interface PolicyView {
  readonly executionEnabled: boolean;
  readonly killSwitch: boolean;
  readonly maxSlippageBps: number;
  readonly capsSol: SpendCaps;
  readonly capsUsdc: SpendCaps;
  readonly usedTodaySol: bigint;
  readonly usedTodayUsdc: bigint;
}

export interface QuoteCard {
  /** Server-generated id the confirm button is bound to; the pending intent is stashed under it. */
  readonly pendingId: string;
  readonly text: string;
  readonly canConfirm: boolean;
  readonly warnings: readonly string[];
}

export interface TradeOutcome {
  readonly ok: boolean;
  readonly text: string;
  readonly signature: string | undefined;
}

export interface SwapRequest {
  readonly kind: 'buy' | 'sell' | 'swap';
  /** UI units of the INPUT asset (e.g. 0.5 SOL). */
  readonly amountUi: number;
  readonly inputMint: string;
  readonly outputMint: string;
  readonly slippageBps: number | undefined;
}

/** Token accounting for an agent turn, summed across every LLM call it made. */
export interface AgentUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  /** Number of LLM round-trips (model calls) the turn took. */
  readonly calls: number;
}

/** Result of an LLM agent turn: free text, optionally with a trade card the user must confirm. */
export interface AgentTurnResult {
  readonly text: string;
  readonly card: QuoteCard | undefined;
  /** Best-effort token usage for the whole turn (present when the provider reports usage). */
  readonly usage?: AgentUsage;
}

/**
 * The facade the Telegram channel consumes and the engine implements. Keeps all
 * orchestration (tools, kernel, gateway, pending-intent storage) on the engine
 * side so the channel is pure presentation.
 */
export interface TradingRuntime {
  readonly ownerIds: readonly number[];
  walletView(): Promise<WalletView>;
  policyView(): Promise<PolicyView>;
  setExecutionEnabled(on: boolean): Promise<void>;
  panic(): Promise<void>;
  /** Resolve a user-typed symbol or pasted mint address to a mint (deterministic; null if unknown). */
  resolveMint(symbolOrMint: string): { mint: string; symbol: string } | null;
  quoteSwap(req: SwapRequest): Promise<QuoteCard>;
  confirmTrade(pendingId: string, byUserId: number): Promise<TradeOutcome>;
  rejectTrade(pendingId: string): Promise<void>;
  scanToken(mint: string): Promise<string>;
  chat(userId: number, text: string): Promise<string>;
  /** A full LLM agent turn — may call read tools and propose a trade (which the user confirms). */
  agentTurn(userId: number, text: string): Promise<AgentTurnResult>;
  /** Live buy/sell-pressure + rug signals for a token from the local trade tape. */
  signals(symbolOrMint: string): Promise<string>;
  /** List this user's autonomous strategies. */
  strategies(userId: number): Promise<string>;
  /** Create an autonomous strategy (dca/twap/trailing_stop/take_profit). Returns a confirmation. */
  startStrategy(userId: number, kind: string, params: Record<string, number | string>): Promise<string>;
}
