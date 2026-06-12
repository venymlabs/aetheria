import type { z } from 'zod';
import type { Capability, ToolCategory } from './enums';
import type { QuoteSummary, TradeIntent } from './intent';
import type { TradeGateway } from './kernel';
import type { ToolServices } from './services';

export interface ToolLogger {
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
  debug(msg: string, meta?: Record<string, unknown>): void;
}

export interface ToolContext {
  /** base58 pubkey of the on-machine wallet. */
  readonly ownerWallet: string;
  readonly rpcUrl: string;
  readonly services: ToolServices;
  /** The ONLY path to value movement. A read-only tool is handed a gateway that rejects execution. */
  readonly gateway: TradeGateway;
  readonly log: ToolLogger;
  readonly signal: AbortSignal | undefined;
}

/** What a `simulate()` returns — a real quote, never a signature. */
export interface Preview {
  readonly summary: string;
  readonly quote: QuoteSummary | undefined;
  readonly warnings: readonly string[];
  /** For sign/spend tools, the executable intent the kernel will re-validate. */
  readonly intent: TradeIntent | undefined;
  readonly data: unknown | undefined;
}

export interface ToolResult {
  readonly isError: boolean;
  readonly text: string; // LLM- and human-facing
  readonly data: unknown | undefined; // structured payload
}

export interface ExecPolicy {
  readonly timeoutMs: number;
  readonly retries: number; // spend tools = 0
  readonly idempotent: boolean; // spend tools = false
}

export interface ToolExecOptions {
  readonly idempotencyKey: string;
  readonly confirmedByUser?: boolean;
}

/**
 * One ToolDefinition is the single source of truth that yields the LLM
 * function-calling schema, the Telegram command, the MCP tool, and the runtime
 * executor — all validated against the same zod schema.
 */
export interface ToolDefinition<Cfg = unknown> {
  readonly name: string; // [action]_[protocol], e.g. swap_jupiter
  readonly category: ToolCategory;
  readonly description: string;
  readonly capabilities: readonly Capability[];
  readonly execPolicy: ExecPolicy;
  readonly configSchema: z.ZodType<Cfg>;

  /** REAL quote/route/impact; never signs. Safe to call to build a quote card. */
  simulate(ctx: ToolContext, cfg: Cfg): Promise<Preview>;

  /** Non-throwing executor. sign/spend tools MUST route through ctx.gateway.execute(); they never sign directly. */
  execute(ctx: ToolContext, cfg: Cfg, opts: ToolExecOptions): Promise<ToolResult>;
}

export function hasCapability(tool: Pick<ToolDefinition, 'capabilities'>, cap: Capability): boolean {
  return tool.capabilities.includes(cap);
}

/** A tool moves value iff it declares `sign` or `spend`. */
export function movesValue(caps: readonly Capability[]): boolean {
  return caps.includes('sign') || caps.includes('spend');
}
