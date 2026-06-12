import type { MintInfo } from './kernel';

/** A normalized token snapshot from whatever market-data source answered. */
export interface TokenSnapshot {
  readonly mint: string;
  readonly symbol: string | undefined;
  readonly name: string | undefined;
  readonly decimals: number;
  readonly priceUsd: number | undefined;
  readonly liquidityUsd: number | undefined;
  readonly volume24hUsd: number | undefined;
  readonly priceChange24hPct: number | undefined;
  readonly fdvUsd: number | undefined;
  /** Concentration of supply in the top 10 holders (0..100); a high value flags rug risk. */
  readonly top10HolderPct: number | undefined;
  readonly isToken2022: boolean;
  readonly source: string;
  readonly warnings: readonly string[];
}

export interface MarketDataClient {
  tokenSnapshot(mint: string): Promise<TokenSnapshot>;
}

export interface TokenHolding {
  readonly mint: string;
  readonly amount: bigint;
  readonly decimals: number;
  readonly programId: string;
  readonly symbol: string | undefined;
}

export interface SolanaReader {
  getSolLamports(owner: string): Promise<bigint>;
  getTokenHoldings(owner: string): Promise<readonly TokenHolding[]>;
  getMintInfo(mint: string): Promise<MintInfo>;
}

/** A Jupiter quote (phase 1 uses the quote→swap flow with self-RPC landing; Ultra arrives later). */
export interface JupQuote {
  readonly inputMint: string;
  readonly outputMint: string;
  readonly inAmount: bigint;
  readonly outAmount: bigint;
  /** Slippage-adjusted worst-case out (Jupiter's otherAmountThreshold) — the route's min-out. */
  readonly otherAmountThreshold: bigint;
  readonly priceImpactPct: number;
  readonly slippageBps: number;
  readonly routeLabel: string;
  readonly contextSlot: number | undefined;
  /** Opaque provider payload to hand back to buildSwap. The kernel never trusts this. */
  readonly raw: unknown;
}

/** A fully-built unsigned swap transaction + the blockhash lifecycle the kernel will own. */
export interface SwapBuild {
  readonly swapTransactionB64: string;
  readonly recentBlockhash: string;
  readonly lastValidBlockHeight: number;
  readonly prioritizationFeeLamports: number;
}

export interface JupiterClient {
  quote(args: { inputMint: string; outputMint: string; amount: bigint; slippageBps: number }): Promise<JupQuote>;
  buildSwap(args: { quote: JupQuote; userPublicKey: string; priorityFeeLamports: number }): Promise<SwapBuild>;
}

/** The bundle of read-only clients available to a tool at runtime. */
export interface ToolServices {
  readonly solana: SolanaReader;
  readonly jupiter: JupiterClient;
  readonly market: MarketDataClient;
}
