import { z } from 'zod';
import { formatAmount, SOL_DECIMALS, type ToolContext, type ToolDefinition } from '@aetheria/shared';
import { shortMint } from './util';

const configSchema = z.object({ verbose: z.boolean().optional() });
type Config = z.infer<typeof configSchema>;

async function render(ctx: ToolContext): Promise<string> {
  const [lamports, holdings] = await Promise.all([
    ctx.services.solana.getSolLamports(ctx.ownerWallet),
    ctx.services.solana.getTokenHoldings(ctx.ownerWallet),
  ]);
  const lines = [`Wallet ${ctx.ownerWallet}`, `SOL: ${formatAmount(lamports, SOL_DECIMALS)}`];
  const sorted = [...holdings].sort((a, b) => (a.amount < b.amount ? 1 : -1)).slice(0, 15);
  for (const h of sorted) lines.push(`${shortMint(h.mint)}: ${formatAmount(h.amount, h.decimals)}`);
  if (holdings.length === 0) lines.push('(no SPL tokens)');
  return lines.join('\n');
}

/** Read the on-machine wallet's SOL + SPL holdings. Read-only — never builds an intent. */
export const walletBalanceTool: ToolDefinition<Config> = {
  name: 'wallet_balance',
  category: 'wallet',
  description: 'Show the wallet SOL balance and SPL token holdings.',
  capabilities: ['read', 'read_state', 'network'],
  execPolicy: { timeoutMs: 15_000, retries: 2, idempotent: true },
  configSchema,
  async simulate(ctx) {
    return { summary: await render(ctx), quote: undefined, warnings: [], intent: undefined, data: undefined };
  },
  async execute(ctx) {
    return { isError: false, text: await render(ctx), data: undefined };
  },
};
