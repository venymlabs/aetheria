import { z } from 'zod';
import { fromBaseUnits, SOL_DECIMALS, type ToolContext, type ToolDefinition, WSOL_MINT } from '@aetheria/shared';
import { fmtUsd, shortMint } from './util';

const configSchema = z.object({ limit: z.number().int().positive().max(50).optional() });
type Config = z.infer<typeof configSchema>;

const MAX_PRICED = 15;

async function render(ctx: ToolContext, limit: number): Promise<string> {
  const [lamports, holdings] = await Promise.all([
    ctx.services.solana.getSolLamports(ctx.ownerWallet),
    ctx.services.solana.getTokenHoldings(ctx.ownerWallet),
  ]);

  const solUi = fromBaseUnits(lamports, SOL_DECIMALS);
  const top = [...holdings].sort((a, b) => (a.amount < b.amount ? 1 : -1)).slice(0, Math.min(limit, MAX_PRICED));

  // Price SOL + the top holdings concurrently; missing prices are tolerated.
  const [solSnap, snaps] = await Promise.all([
    ctx.services.market.tokenSnapshot(WSOL_MINT).catch(() => null),
    Promise.all(top.map((h) => ctx.services.market.tokenSnapshot(h.mint).catch(() => null))),
  ]);

  const solPrice = solSnap?.priceUsd;
  let totalUsd = solPrice !== undefined ? solUi * solPrice : 0;
  let priced = solPrice !== undefined;

  const lines = [`Positions for ${shortMint(ctx.ownerWallet)}`];
  lines.push(`SOL ${solUi.toLocaleString('en-US', { maximumFractionDigits: 4 })}${solPrice !== undefined ? `  (${fmtUsd(solUi * solPrice)})` : ''}`);

  top.forEach((h, i) => {
    const snap = snaps[i];
    const ui = fromBaseUnits(h.amount, h.decimals);
    const px = snap?.priceUsd;
    const valueUsd = px !== undefined ? ui * px : undefined;
    if (valueUsd !== undefined) {
      totalUsd += valueUsd;
      priced = true;
    }
    const label = snap?.symbol ?? shortMint(h.mint);
    lines.push(
      `${label} ${ui.toLocaleString('en-US', { maximumFractionDigits: 4 })}` + (valueUsd !== undefined ? `  (${fmtUsd(valueUsd)})` : '  (price n/a)'),
    );
  });

  if (holdings.length === 0) lines.push('(no SPL tokens)');
  if (holdings.length > top.length) lines.push(`…and ${holdings.length - top.length} more`);
  if (priced) lines.push('', `approx total: ${fmtUsd(totalUsd)} (priced holdings only)`);
  return lines.join('\n');
}

/** List wallet holdings valued in USD. Read-only — never builds an intent. */
export const listPositionsTool: ToolDefinition<Config> = {
  name: 'list_positions',
  category: 'wallet',
  description: 'List the wallet holdings (SOL + SPL tokens) with approximate USD values and a portfolio total.',
  capabilities: ['read', 'read_state', 'network'],
  execPolicy: { timeoutMs: 20_000, retries: 2, idempotent: true },
  configSchema,
  async simulate(ctx, cfg) {
    return { summary: await render(ctx, cfg.limit ?? MAX_PRICED), quote: undefined, warnings: [], intent: undefined, data: undefined };
  },
  async execute(ctx, cfg) {
    return { isError: false, text: await render(ctx, cfg.limit ?? MAX_PRICED), data: undefined };
  },
};
