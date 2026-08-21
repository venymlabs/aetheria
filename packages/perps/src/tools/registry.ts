import type { ToolDefinition } from '@aetheria/shared';
import type { PerpsToolDeps } from './deps';
import { makePerpsAdjustTool } from './perps-adjust';
import { makePerpsCloseTool } from './perps-close';
import { makePerpsMarketsTool } from './perps-markets';
import { makePerpsOpenTool } from './perps-open';
import { makePerpsPositionsTool } from './perps-positions';

/** Heterogeneous tool container — mirrors `AnyTool` in `@aetheria/tools`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyPerpsTool = ToolDefinition<any>;

export interface PerpsToolset {
  readonly all: readonly AnyPerpsTool[];
  /** The two read tools — safe to expose to the model without any confirm ceremony. */
  readonly reads: readonly AnyPerpsTool[];
  /** The three proposing tools. They build intents and stop; none of them executes. */
  readonly proposals: readonly AnyPerpsTool[];
  get(name: string): AnyPerpsTool | undefined;
}

/**
 * Build the perps toolset over a venue.
 *
 * A factory rather than a module-level constant because the tools need a venue
 * and a live policy getter, and `@aetheria/shared`'s `ToolContext` — which this
 * package deliberately does not modify — carries neither.
 */
export function createPerpsTools(deps: PerpsToolDeps): PerpsToolset {
  const reads: AnyPerpsTool[] = [makePerpsMarketsTool(deps), makePerpsPositionsTool(deps)];
  const proposals: AnyPerpsTool[] = [makePerpsOpenTool(deps), makePerpsCloseTool(deps), makePerpsAdjustTool(deps)];
  const all = [...reads, ...proposals];
  return {
    all,
    reads,
    proposals,
    get: (name: string) => all.find((t) => t.name === name),
  };
}

export const PERPS_TOOL_NAMES = ['perps_markets', 'perps_positions', 'perps_open', 'perps_close', 'perps_adjust'] as const;
export type PerpsToolName = (typeof PERPS_TOOL_NAMES)[number];
