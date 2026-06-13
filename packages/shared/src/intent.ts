import type { IntentKind, LandMode, MintProvenance } from './enums';
import type { TokenAmount } from './money';

/** A compact, display-and-verify summary of an aggregator quote. */
export interface QuoteSummary {
  readonly inAmount: bigint; // base units of the input mint
  readonly outAmount: bigint; // expected out (base units)
  readonly minOutAmount: bigint; // worst-case out the route guarantees (otherAmountThreshold)
  readonly priceImpactPct: number; // 0..100
  readonly routeLabel: string; // e.g. "Raydium → Orca"
  readonly slippageBps: number; // slippage the route was built with (already clamped)
  readonly contextSlot: number | undefined;
}

/**
 * A TradeIntent is the ONLY thing a sign/spend tool may produce. It is plain,
 * journalable data — never a function, never a secret. The kernel re-validates
 * every safety-relevant field from scratch; nothing here is trusted on faith.
 */
export interface TradeIntent {
  readonly kind: IntentKind; // 'swap' (phase 1)
  readonly source: string; // tool that built it, e.g. 'swap_jupiter'

  /** What LEAVES the wallet — THE spend the kernel caps on (the input leg). */
  readonly input: TokenAmount;
  /** What should arrive. */
  readonly output: { readonly mint: string; readonly decimals: number };

  /** Provenance of the mints; 'untrusted' requires an explicit user confirmation. */
  readonly inputProvenance: MintProvenance;
  readonly outputProvenance: MintProvenance;

  /** The unsigned transaction the tool built, base64 wire format (the canonical repr). */
  readonly unsignedTxBase64: string;
  /** The blockhash the tx was built with and its expiry height (the reconciler owns this lifecycle). */
  readonly recentBlockhash: string;
  readonly lastValidBlockHeight: number;

  /** How to land it. */
  readonly landMode: LandMode;
  /** Opaque per-landmode handle (e.g. Jupiter Ultra requestId). Never secret. */
  readonly landHandle: string | undefined;

  /**
   * The priority fee (lamports) the built transaction will pay. Surfaced on the
   * intent so the kernel can hard-cap it against policy — a tool/LLM can never
   * set an unbounded fee that silently drains the wallet on top of the spend.
   */
  readonly priorityFeeLamports: number;

  /** The route/quote, for display and the post-confirm balance-delta check. */
  readonly quote: QuoteSummary;

  /** Human-facing one-liner the tool proposes (the kernel may override on display). */
  readonly summary: string;
}
