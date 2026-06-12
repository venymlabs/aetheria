import { GuardError, type PolicyConfig, slippageBps, type TradeIntent } from '@aetheria/shared';

/** Tolerance between the route's encoded min-out and the clamped slippage (rounding/oracle drift). */
const MIN_OUT_TOLERANCE_BPS = 50;

export interface GuardOptions {
  readonly dryRun: boolean;
  readonly confirmedByUser: boolean;
}

/**
 * Deterministic, side-effect-free guards that don't need network I/O. These are
 * sourced entirely from engine-owned policy + the intent's own claims; nothing
 * here trusts LLM output. Throws GuardError on the first failure.
 */
export function staticGuards(policy: PolicyConfig, intent: TradeIntent, opts: GuardOptions): void {
  if (policy.killSwitch) {
    throw new GuardError('KILL_SWITCH', 'kill switch is engaged — all trading is halted');
  }
  if (!opts.dryRun && !policy.executionEnabled) {
    throw new GuardError('EXECUTION_DISABLED', 'execution is disabled — Aetheria is in dry-run. Use /enable to arm.');
  }
  if (intent.kind !== 'swap') {
    throw new GuardError('INVALID_INTENT', `unsupported intent kind: ${String(intent.kind)}`);
  }
  if (intent.input.amount <= 0n) {
    throw new GuardError('INVALID_INTENT', 'input amount must be positive');
  }
  if (!intent.unsignedTxBase64) {
    throw new GuardError('INVALID_INTENT', 'intent is missing its built transaction');
  }

  // Untrusted (model/metadata-sourced) mints require an explicit human confirmation.
  if ((intent.inputProvenance === 'untrusted' || intent.outputProvenance === 'untrusted') && !opts.confirmedByUser) {
    throw new GuardError('MINT_NOT_PINNED', 'a mint in this trade is not pinned by you — explicit confirmation required');
  }

  // Slippage is hard-clamped regardless of what the user or the LLM asked for.
  if (intent.quote.slippageBps > policy.maxSlippageBps) {
    throw new GuardError(
      'SLIPPAGE_EXCEEDED',
      `slippage ${intent.quote.slippageBps}bps exceeds max ${policy.maxSlippageBps}bps`,
    );
  }

  // The route's worst-case out must be consistent with the clamped slippage.
  const impliedBps = slippageBps(intent.quote.outAmount, intent.quote.minOutAmount);
  if (impliedBps > policy.maxSlippageBps + MIN_OUT_TOLERANCE_BPS) {
    throw new GuardError('MIN_OUT_MISMATCH', `route min-out implies ${impliedBps}bps slippage, above the clamp`);
  }

  // Mint allow/deny on both legs.
  for (const mint of [intent.input.mint, intent.output.mint]) {
    if (policy.mintDenylist.includes(mint)) {
      throw new GuardError('MINT_DENIED', `mint ${mint} is on the denylist`);
    }
    if (policy.mintAllowlist && !policy.mintAllowlist.includes(mint)) {
      throw new GuardError('MINT_DENIED', `mint ${mint} is not on the allowlist`);
    }
  }
}
