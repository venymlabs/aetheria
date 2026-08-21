import type { RugHeat } from '@aetheria/data';
import type { ChainReader } from '../chain';
import type { PoolGuardConfig } from '../guards';
import { defaultPoolGuardConfig } from '../guards';
import type { PumpFunClient } from '../pumpfun/client';
import { defaultRebalancePolicy, type RebalancePolicy } from '../rebalance/decide';
import { RebalanceLedger } from '../rebalance/ledger';
import type { AmmVenue } from '../types';

/**
 * What the pools tools need beyond the standard `ToolContext`.
 *
 * `ToolContext` lives in `@aetheria/shared` and this package must not widen it —
 * that file is shared with two other work-streams. So the tools are **factories**
 * closed over these deps rather than free-standing constants: `makePoolsTools(deps)`
 * hands back the same `ToolDefinition` objects the rest of the registry expects.
 * The wiring cost is one call in `apps/engine`.
 */

/** Structural view of `SignalsEngine` — the real engine satisfies this as-is. */
export interface RugHeatSource {
  rugHeatScore(mint: string, windowMs?: number): RugHeat;
}

export interface PoolsDeps {
  readonly venue: AmmVenue;
  readonly curve: PumpFunClient;
  readonly chain: ChainReader;
  readonly guards: PoolGuardConfig;
  readonly rebalancePolicy: RebalancePolicy;
  readonly ledger: RebalanceLedger;
  /**
   * Live rug-heat, from `@aetheria/data`'s `SignalsEngine`. Omitting it does not
   * make the tools permissive — `guardRugHeat` refuses on a missing reading, so an
   * unwired signals engine means no buys, not unchecked buys.
   */
  readonly signals?: RugHeatSource;
  /**
   * Ask the PumpPortal watcher to start following a mint. The tape starts empty, so
   * a never-seen mint scores 60/100 ("no trades in window") and is refused; calling
   * this on the read path warms it for the next attempt.
   */
  readonly watch?: (mint: string) => void;
  readonly now?: () => number;
  /** Baseline tip. The kernel re-caps the built fee against policy regardless. */
  readonly priorityFeeLamports?: number;
}

export const DEFAULT_PRIORITY_FEE_LAMPORTS = 200_000;

export interface PoolsDepsInput extends Omit<PoolsDeps, 'guards' | 'rebalancePolicy' | 'ledger'> {
  readonly guards?: PoolGuardConfig;
  readonly rebalancePolicy?: RebalancePolicy;
  readonly ledger?: RebalanceLedger;
}

export function resolveDeps(input: PoolsDepsInput): PoolsDeps {
  return {
    ...input,
    guards: input.guards ?? defaultPoolGuardConfig(),
    rebalancePolicy: input.rebalancePolicy ?? defaultRebalancePolicy(),
    ledger: input.ledger ?? new RebalanceLedger(),
    now: input.now ?? (() => Date.now()),
    priorityFeeLamports: input.priorityFeeLamports ?? DEFAULT_PRIORITY_FEE_LAMPORTS,
  };
}

/** Rug-heat for a mint, or null when no signals engine is wired (⇒ a refusal upstream). */
export function readRugHeat(deps: PoolsDeps, mint: string): RugHeat | null {
  if (!deps.signals) return null;
  try {
    return deps.signals.rugHeatScore(mint);
  } catch {
    return null;
  }
}
