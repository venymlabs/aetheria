/**
 * Spend caps, denominated in the INPUT-LEG quote asset (SOL or USDC) in base
 * units. The cap is on what *leaves* the wallet, so no price oracle is needed
 * to enforce it — a brand-new memecoin with a broken oracle cannot bypass it.
 */
export interface SpendCaps {
  readonly perTrade: bigint;
  readonly perHour: bigint;
  readonly perDay: bigint;
}

/**
 * The deterministic safety policy. Lives in the kernel, never in a prompt, and
 * is re-read at the metal inside TradeGateway.execute(). Nothing in here is ever
 * sourced from LLM output or tool/caller input.
 */
export interface PolicyConfig {
  /** Master arm. Defaults to false — Aetheria boots in dry-run until you `/enable`. */
  readonly executionEnabled: boolean;
  /** Hard stop. When true, every value-moving action is refused. */
  readonly killSwitch: boolean;

  /** Slippage is hard-clamped to this regardless of what the user or the LLM asks for. */
  readonly maxSlippageBps: number;

  /** Caps when the input leg is SOL/wSOL. */
  readonly capsSol: SpendCaps;
  /** Caps when the input leg is USDC/USDT. */
  readonly capsUsdc: SpendCaps;

  /** null = allow any mint (subject to the denylist). Non-null = strict allowlist. */
  readonly mintAllowlist: readonly string[] | null;
  readonly mintDenylist: readonly string[];

  /** Phase 1: false — Token-2022 mints are detected and refused rather than mis-accounted. */
  readonly allowToken2022: boolean;

  /** Priority fee ceiling: min(absolute lamports, bps-of-notional). Never unbounded, never LLM-chosen. */
  readonly priorityFeeMaxLamports: bigint;
  readonly priorityFeeMaxBps: number;
}
