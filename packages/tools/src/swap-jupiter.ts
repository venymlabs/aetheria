import { z } from 'zod';
import {
  fromBaseUnits,
  type Preview,
  type QuoteSummary,
  toBaseUnits,
  type ToolContext,
  type ToolDefinition,
  type ToolResult,
  type TradeIntent,
} from '@aetheria/shared';
import { shortMint } from './util';

const DEFAULT_SLIPPAGE_BPS = 50;
// Baseline tip; the kernel re-caps the *actual* built fee against policy
// (min absolute lamports, bps-of-notional), so this can never run away.
const DEFAULT_PRIORITY_FEE_LAMPORTS = 200_000; // ~0.0002 SOL

const configSchema = z.object({
  inputMint: z.string().min(32),
  outputMint: z.string().min(32),
  amountUi: z.number().positive(),
  slippageBps: z.number().int().positive().max(5000).optional(),
  inputProvenance: z.enum(['user', 'watchlist', 'untrusted']).optional(),
  outputProvenance: z.enum(['user', 'watchlist', 'untrusted']).optional(),
});
type Config = z.infer<typeof configSchema>;

/** Build a complete, kernel-ready intent from a fresh Jupiter quote. Never signs. */
async function buildIntent(ctx: ToolContext, cfg: Config): Promise<{ intent: TradeIntent; quote: QuoteSummary; warnings: string[] }> {
  const [inInfo, outInfo] = await Promise.all([
    ctx.services.solana.getMintInfo(cfg.inputMint),
    ctx.services.solana.getMintInfo(cfg.outputMint),
  ]);

  const amount = toBaseUnits(cfg.amountUi, inInfo.decimals);
  const slippageBps = cfg.slippageBps ?? DEFAULT_SLIPPAGE_BPS;

  const q = await ctx.services.jupiter.quote({
    inputMint: cfg.inputMint,
    outputMint: cfg.outputMint,
    amount,
    slippageBps,
  });
  const build = await ctx.services.jupiter.buildSwap({
    quote: q,
    userPublicKey: ctx.ownerWallet,
    priorityFeeLamports: DEFAULT_PRIORITY_FEE_LAMPORTS,
  });

  const quote: QuoteSummary = {
    inAmount: q.inAmount,
    outAmount: q.outAmount,
    minOutAmount: q.otherAmountThreshold,
    priceImpactPct: q.priceImpactPct,
    routeLabel: q.routeLabel,
    slippageBps: q.slippageBps,
    contextSlot: q.contextSlot,
  };

  const outUi = fromBaseUnits(q.outAmount, outInfo.decimals).toLocaleString('en-US', { maximumFractionDigits: 6 });
  const summary =
    `Swap ${cfg.amountUi} ${shortMint(cfg.inputMint)} → ~${outUi} ${shortMint(cfg.outputMint)}` +
    ` · ${q.priceImpactPct.toFixed(2)}% impact · ${q.routeLabel} · slippage ${q.slippageBps}bps`;

  const warnings: string[] = [];
  if (q.priceImpactPct > 5) warnings.push(`high price impact ${q.priceImpactPct.toFixed(1)}%`);
  if (inInfo.isToken2022 || outInfo.isToken2022) warnings.push('Token-2022 mint — the kernel refuses these in phase 1');

  const intent: TradeIntent = {
    kind: 'swap',
    source: 'swap_jupiter',
    input: { mint: cfg.inputMint, amount, decimals: inInfo.decimals },
    output: { mint: cfg.outputMint, decimals: outInfo.decimals },
    inputProvenance: cfg.inputProvenance ?? 'user',
    outputProvenance: cfg.outputProvenance ?? 'user',
    unsignedTxBase64: build.swapTransactionB64,
    recentBlockhash: build.recentBlockhash,
    lastValidBlockHeight: build.lastValidBlockHeight,
    landMode: 'self-rpc',
    landHandle: undefined,
    priorityFeeLamports: build.prioritizationFeeLamports,
    quote,
    summary,
  };
  return { intent, quote, warnings };
}

/** Quote + execute a Jupiter swap. execute() only ever hands an intent to the kernel — it never signs. */
export const swapJupiterTool: ToolDefinition<Config> = {
  name: 'swap_jupiter',
  category: 'swap',
  description: 'Quote and execute a Solana token swap via Jupiter (self-RPC landing). Builds an intent for the kernel; never signs directly.',
  capabilities: ['sign', 'spend', 'network'],
  execPolicy: { timeoutMs: 30_000, retries: 0, idempotent: false },
  configSchema,
  async simulate(ctx, cfg): Promise<Preview> {
    const { intent, quote, warnings } = await buildIntent(ctx, cfg);
    return { summary: intent.summary, quote, warnings, intent, data: undefined };
  },
  async execute(ctx, cfg, opts): Promise<ToolResult> {
    const { intent } = await buildIntent(ctx, cfg);
    const r = await ctx.gateway.execute(intent, {
      idempotencyKey: opts.idempotencyKey,
      confirmedByUser: opts.confirmedByUser ?? false,
    });
    if (r.error && r.state !== 'confirmed') {
      return { isError: true, text: `${r.error.code}: ${r.error.message}`, data: r };
    }
    const sigLine = r.signature ? `\nsig: ${r.signature}` : '';
    return { isError: false, text: r.summary + sigLine, data: r };
  },
};

export { buildIntent as buildSwapIntent };
export type { Config as SwapJupiterConfig };
