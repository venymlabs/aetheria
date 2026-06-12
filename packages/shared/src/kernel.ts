import type { TradeState } from './enums';
import type { TradeIntent } from './intent';
import type { SignedTx } from './wallet';

/** A monotonic-ish clock seam so the selfcheck harness can drive deterministic time. */
export interface Clock {
  now(): number; // epoch ms
}

// ── Service ports the kernel depends on (implemented by @aetheria/integrations) ──

export interface MintInfo {
  readonly mint: string;
  readonly decimals: number;
  readonly programId: string; // SPL Token vs Token-2022 program id
  readonly isToken2022: boolean;
  readonly freezeAuthority: string | null;
  readonly mintAuthority: string | null;
}

export interface MintInspector {
  inspect(mint: string): Promise<MintInfo>;
}

export interface SimOutcome {
  readonly ok: boolean;
  readonly err: unknown | undefined;
  readonly logs: readonly string[] | undefined;
  readonly unitsConsumed: number | undefined;
}

export interface Simulator {
  /** Preflight sanity check only — validates the tx won't error against current state. NOT a price guarantee. */
  simulate(wireBase64: string): Promise<SimOutcome>;
}

export interface BalanceReader {
  /** Owned base-unit balance of `mint` for `owner`. Native SOL is read via the WSOL sentinel mint. */
  readBalance(owner: string, mint: string): Promise<bigint>;
}

export interface Broadcaster {
  /** Submit an already-signed tx and return its on-chain signature. `landHandle` is per land-mode. */
  broadcast(signed: SignedTx, landHandle: string | undefined): Promise<{ signature: string }>;
}

export type ConfirmStatus = 'confirmed' | 'expired' | 'failed';

export interface ConfirmOutcome {
  readonly status: ConfirmStatus;
  readonly slot: number | undefined;
  readonly err: unknown | undefined;
}

export interface Confirmer {
  confirm(signature: string, lastValidBlockHeight: number, signal?: AbortSignal): Promise<ConfirmOutcome>;
}

// ── The public money path ──

export interface ExecuteOptions {
  /** Server-generated idempotency key (see newIdempotencyKey). Required. */
  readonly idempotencyKey: string;
  /** Force simulate-only regardless of policy (used by quote cards before Confirm). */
  readonly dryRun?: boolean;
  /** True iff a human pressed Confirm — required for any untrusted-provenance mint. */
  readonly confirmedByUser?: boolean;
}

export interface FillReport {
  readonly inputDelta: bigint; // negative = spent
  readonly outputDelta: bigint; // positive = received
  readonly effectiveSlippageBps: number;
}

export interface ExecuteResult {
  readonly tradeId: string;
  readonly state: TradeState;
  readonly signature: string | undefined;
  readonly simulated: boolean;
  readonly summary: string;
  readonly fill: FillReport | undefined;
  readonly error: { readonly code: string; readonly message: string } | undefined;
}

/**
 * TradeGateway — the single deterministic chokepoint every value-moving action
 * passes through. The LLM can reach it only by handing it a structured intent,
 * which it re-validates from scratch.
 */
export interface TradeGateway {
  execute(intent: TradeIntent, opts: ExecuteOptions): Promise<ExecuteResult>;
}
