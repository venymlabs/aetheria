import { z } from 'zod';
import type { ToolContext, ToolDefinition } from '@aetheria/shared';
import { fmtUsd, shortMint } from './util';

const configSchema = z.object({ mint: z.string().min(32) });
type Config = z.infer<typeof configSchema>;

async function render(ctx: ToolContext, mint: string): Promise<{ text: string; warnings: string[] }> {
  const [snap, info] = await Promise.all([
    ctx.services.market.tokenSnapshot(mint),
    ctx.services.solana.getMintInfo(mint).catch(() => null),
  ]);

  const warnings: string[] = [...snap.warnings];
  if (info?.isToken2022) warnings.push('Token-2022 program (transfer fees/hooks possible — refused by the kernel in phase 1)');
  if (info && info.mintAuthority) warnings.push('mint authority is still active (supply can be inflated)');
  if (info && info.freezeAuthority) warnings.push('freeze authority is active (accounts can be frozen)');
  if (snap.top10HolderPct !== undefined && snap.top10HolderPct > 70) {
    warnings.push(`top-10 holders own ${snap.top10HolderPct.toFixed(0)}% (high rug risk)`);
  }

  const name = snap.symbol ?? snap.name ?? shortMint(mint);
  const lines = [
    `${name}  ${shortMint(mint)}`,
    `price ${fmtUsd(snap.priceUsd)}   24h ${snap.priceChange24hPct === undefined ? 'n/a' : `${snap.priceChange24hPct.toFixed(1)}%`}`,
    `liquidity ${fmtUsd(snap.liquidityUsd)}   vol24h ${fmtUsd(snap.volume24hUsd)}`,
    `fdv ${fmtUsd(snap.fdvUsd)}   source ${snap.source}`,
  ];
  if (warnings.length) lines.push('', '⚠ ' + warnings.join('\n⚠ '));
  return { text: lines.join('\n'), warnings };
}

/** Scan a token: price/liquidity/volume from market data + on-chain authority/rug flags. Read-only. */
export const scanTokenTool: ToolDefinition<Config> = {
  name: 'scan_token',
  category: 'data',
  description: 'Scan a Solana token by mint: price, liquidity, volume, and rug-risk flags (authorities, holder concentration).',
  capabilities: ['read', 'network'],
  execPolicy: { timeoutMs: 15_000, retries: 2, idempotent: true },
  configSchema,
  async simulate(ctx, cfg) {
    const { text, warnings } = await render(ctx, cfg.mint);
    return { summary: text, quote: undefined, warnings, intent: undefined, data: undefined };
  },
  async execute(ctx, cfg) {
    const { text } = await render(ctx, cfg.mint);
    return { isError: false, text, data: undefined };
  },
};
