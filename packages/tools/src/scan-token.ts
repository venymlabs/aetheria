import { z } from 'zod';
import type { ToolContext, ToolDefinition } from '@aetheria/shared';
import { fmtUsd, shortMint } from './util';

const configSchema = z.object({ mint: z.string().min(32) });
type Config = z.infer<typeof configSchema>;

/** A token risk score from market-data + on-chain authority flags (0 = clean, higher = riskier). */
function assess(
  snap: { liquidityUsd?: number; volume24hUsd?: number; top10HolderPct?: number; isToken2022: boolean },
  info: { isToken2022: boolean; mintAuthority: string | null; freezeAuthority: string | null } | null,
): { warnings: string[]; flags: number } {
  const warnings: string[] = [];
  if (info?.isToken2022 || snap.isToken2022)
    warnings.push('Token-2022 program (transfer fees/hooks possible — refused by the kernel in phase 1)');
  if (info?.mintAuthority) warnings.push('mint authority is still active (supply can be inflated)');
  if (info?.freezeAuthority) warnings.push('freeze authority is active (your tokens can be frozen)');

  const liq = snap.liquidityUsd;
  if (liq !== undefined) {
    if (liq < 1_000) warnings.push(`extremely thin liquidity (${fmtUsd(liq)}) — you may not be able to exit`);
    else if (liq < 10_000) warnings.push(`thin liquidity (${fmtUsd(liq)}) — high slippage / exit risk`);
  }
  if (liq !== undefined && liq > 0 && snap.volume24hUsd !== undefined) {
    const turnover = snap.volume24hUsd / liq;
    if (turnover > 20) warnings.push(`very high turnover (${turnover.toFixed(0)}× liquidity in 24h) — churn / wash possible`);
  }
  if (snap.top10HolderPct !== undefined && snap.top10HolderPct > 70) {
    warnings.push(`top-10 holders own ${snap.top10HolderPct.toFixed(0)}% (concentrated — easy to dump)`);
  } else if (snap.top10HolderPct === undefined) {
    warnings.push('holder concentration unavailable (no Birdeye key) — cannot check whale supply');
  }
  return { warnings, flags: warnings.length };
}

function verdict(flags: number): string {
  if (flags === 0) return 'no major flags in available data';
  if (flags <= 1) return 'minor flags — proceed carefully';
  if (flags <= 3) return 'several risk flags — size down / verify';
  return 'many risk flags — treat as high-risk';
}

async function render(ctx: ToolContext, mint: string): Promise<{ text: string; warnings: string[] }> {
  const [snap, info] = await Promise.all([
    ctx.services.market.tokenSnapshot(mint),
    ctx.services.solana.getMintInfo(mint).catch(() => null),
  ]);

  const { warnings, flags } = assess(snap, info);
  warnings.unshift(...snap.warnings.filter((w) => !warnings.includes(w)));

  const name = snap.symbol ?? snap.name ?? shortMint(mint);
  const lines = [
    `${name}  ${shortMint(mint)}`,
    `price ${fmtUsd(snap.priceUsd)}   24h ${snap.priceChange24hPct === undefined ? 'n/a' : `${snap.priceChange24hPct.toFixed(1)}%`}`,
    `liquidity ${fmtUsd(snap.liquidityUsd)}   vol24h ${fmtUsd(snap.volume24hUsd)}`,
    `fdv ${fmtUsd(snap.fdvUsd)}   source ${snap.source}`,
    `risk: ${verdict(flags)}`,
  ];
  if (warnings.length) lines.push('', '⚠ ' + warnings.join('\n⚠ '));
  return { text: lines.join('\n'), warnings };
}

export { assess as assessTokenRisk };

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
