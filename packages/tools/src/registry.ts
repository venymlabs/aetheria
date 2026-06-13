import type { ToolDefinition } from '@aetheria/shared';
import { listPositionsTool } from './list-positions';
import { scanTokenTool } from './scan-token';
import { swapJupiterTool } from './swap-jupiter';
import { walletBalanceTool } from './wallet-balance';

/** Heterogeneous tool container — config types differ per tool, validated at call time via configSchema. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTool = ToolDefinition<any>;

export const ALL_TOOLS: readonly AnyTool[] = [walletBalanceTool, scanTokenTool, listPositionsTool, swapJupiterTool];

export function getTool(name: string): AnyTool | undefined {
  return ALL_TOOLS.find((t) => t.name === name);
}
