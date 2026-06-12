import { Bot, type Context, InlineKeyboard } from 'grammy';
import {
  formatAmount,
  SOL_DECIMALS,
  type SwapRequest,
  type TradingRuntime,
  USDC_DECIMALS,
  WSOL_MINT,
} from '@aetheria/shared';

const HELP = [
  '<b>✦ Aetheria</b> — your on-machine Solana trading copilot.',
  '',
  '<b>Trade</b>',
  '/buy &lt;amount&gt; &lt;token&gt;  — buy a token with SOL',
  '/sell &lt;amount&gt; &lt;token&gt; — sell a token for SOL',
  '/swap &lt;amount&gt; &lt;in&gt; &lt;out&gt;',
  '',
  '<b>Look</b>',
  '/scan &lt;token&gt;  /signals &lt;token&gt;  /wallet  /positions  /limits',
  '',
  '<b>Automate</b>',
  '/dca &lt;token&gt; &lt;amount&gt; &lt;minutes&gt; [budget]',
  '/twap &lt;token&gt; &lt;total&gt; &lt;slices&gt; &lt;minutes&gt; [buy|sell]',
  '/strategies',
  '',
  '<b>Control</b>',
  '/enable (arm live)  /disable  /panic (kill switch)',
  '',
  'Or just talk to me — I can scan tokens and set up trades for you to confirm.',
  'I boot in <b>dry-run</b> — nothing executes until you /enable.',
].join('\n');

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function shortMint(mint: string): string {
  return mint.length > 10 ? `${mint.slice(0, 4)}…${mint.slice(-4)}` : mint;
}

function arg(ctx: Context): string {
  const m = ctx.match;
  return (typeof m === 'string' ? m : '').trim();
}

async function handleSwap(ctx: Context, runtime: TradingRuntime, kind: SwapRequest['kind']): Promise<void> {
  const parts = arg(ctx).split(/\s+/).filter(Boolean);
  const usage =
    kind === 'swap' ? 'Usage: /swap <amount> <inToken> <outToken>' : `Usage: /${kind} <amount> <token>`;

  const amount = Number(parts[0]);
  if (!Number.isFinite(amount) || amount <= 0) {
    await ctx.reply(usage);
    return;
  }

  let inputMint: string;
  let outputMint: string;
  if (kind === 'buy') {
    const tok = parts[1] ? runtime.resolveMint(parts[1]) : null;
    if (!tok) return void (await ctx.reply('Unknown token — paste a mint address. ' + usage));
    inputMint = WSOL_MINT;
    outputMint = tok.mint;
  } else if (kind === 'sell') {
    const tok = parts[1] ? runtime.resolveMint(parts[1]) : null;
    if (!tok) return void (await ctx.reply('Unknown token — paste a mint address. ' + usage));
    inputMint = tok.mint;
    outputMint = WSOL_MINT;
  } else {
    const inTok = parts[1] ? runtime.resolveMint(parts[1]) : null;
    const outTok = parts[2] ? runtime.resolveMint(parts[2]) : null;
    if (!inTok || !outTok) return void (await ctx.reply('Unknown token(s) — paste mint addresses. ' + usage));
    inputMint = inTok.mint;
    outputMint = outTok.mint;
  }

  const req: SwapRequest = { kind, amountUi: amount, inputMint, outputMint, slippageBps: undefined };
  const card = await runtime.quoteSwap(req);
  const keyboard = card.canConfirm
    ? new InlineKeyboard().text('✅ Confirm', `cf:${card.pendingId}`).text('❌ Reject', `rj:${card.pendingId}`)
    : undefined;
  await ctx.reply(esc(card.text), { parse_mode: 'HTML', reply_markup: keyboard });
}

/** Build the Aetheria Telegram bot. Pure presentation over the TradingRuntime — no trading logic here. */
export function createBot(botToken: string, runtime: TradingRuntime): Bot {
  const bot = new Bot(botToken);

  // Authorization gate — only the registered owner(s) may command the bot.
  bot.use(async (ctx, next) => {
    const id = ctx.from?.id;
    if (!id || !runtime.ownerIds.includes(id)) {
      if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: 'Not authorized' });
      else if (ctx.message) await ctx.reply('Aetheria is private to its owner.');
      return;
    }
    await next();
  });

  bot.command(['start', 'help'], async (ctx) => {
    await ctx.reply(HELP, { parse_mode: 'HTML' });
  });

  bot.command(['wallet', 'balance', 'positions'], async (ctx) => {
    const w = await runtime.walletView();
    const lines = [`<b>Wallet</b>`, `<code>${esc(w.address)}</code>`, `SOL: <b>${formatAmount(w.solLamports, SOL_DECIMALS)}</b>`];
    for (const h of w.holdings.slice(0, 12)) lines.push(`${esc(shortMint(h.mint))}: ${formatAmount(h.amount, h.decimals)}`);
    if (w.holdings.length === 0) lines.push('<i>no SPL tokens</i>');
    await ctx.reply(lines.join('\n'), { parse_mode: 'HTML' });
  });

  bot.command('limits', async (ctx) => {
    const p = await runtime.policyView();
    const state = `${p.executionEnabled ? '🟢 ARMED' : '🟡 DRY-RUN'}${p.killSwitch ? ' · 🛑 KILL' : ''}`;
    const lines = [
      `<b>Limits</b>  ${state}`,
      `max slippage: ${p.maxSlippageBps} bps`,
      `SOL  trade ${formatAmount(p.capsSol.perTrade, SOL_DECIMALS)} · day ${formatAmount(p.capsSol.perDay, SOL_DECIMALS)} · used ${formatAmount(p.usedTodaySol, SOL_DECIMALS)}`,
      `USDC trade ${formatAmount(p.capsUsdc.perTrade, USDC_DECIMALS)} · day ${formatAmount(p.capsUsdc.perDay, USDC_DECIMALS)} · used ${formatAmount(p.usedTodayUsdc, USDC_DECIMALS)}`,
    ];
    await ctx.reply(lines.join('\n'), { parse_mode: 'HTML' });
  });

  bot.command('enable', async (ctx) => {
    await runtime.setExecutionEnabled(true);
    await ctx.reply('🟢 Live execution ARMED. Trades up to your caps will now broadcast. /panic to stop.');
  });
  bot.command('disable', async (ctx) => {
    await runtime.setExecutionEnabled(false);
    await ctx.reply('🟡 Back to dry-run.');
  });
  bot.command('panic', async (ctx) => {
    await runtime.panic();
    await ctx.reply('🛑 KILL SWITCH ENGAGED. All trading halted. /enable to resume.');
  });

  bot.command('scan', async (ctx) => {
    const a = arg(ctx);
    if (!a) return void (await ctx.reply('Usage: /scan <mint or symbol>'));
    const resolved = runtime.resolveMint(a);
    if (!resolved) return void (await ctx.reply('Unknown token — paste a mint address.'));
    const text = await runtime.scanToken(resolved.mint);
    await ctx.reply(`<pre>${esc(text)}</pre>`, { parse_mode: 'HTML' });
  });

  bot.command('buy', (ctx) => handleSwap(ctx, runtime, 'buy'));
  bot.command('sell', (ctx) => handleSwap(ctx, runtime, 'sell'));
  bot.command('swap', (ctx) => handleSwap(ctx, runtime, 'swap'));

  bot.command('signals', async (ctx) => {
    const a = arg(ctx);
    if (!a) return void (await ctx.reply('Usage: /signals <mint or symbol>'));
    const text = await runtime.signals(a);
    await ctx.reply(`<pre>${esc(text)}</pre>`, { parse_mode: 'HTML' });
  });

  bot.command('strategies', async (ctx) => {
    await ctx.reply(esc(await runtime.strategies(ctx.from?.id ?? 0)));
  });

  bot.command('dca', async (ctx) => {
    const parts = arg(ctx).split(/\s+/).filter(Boolean);
    const [token, amt, mins, total] = parts;
    const amount = Number(amt);
    const interval = Number(mins);
    if (!token || !Number.isFinite(amount) || amount <= 0 || !Number.isFinite(interval) || interval <= 0) {
      return void (await ctx.reply('Usage: /dca <token> <amountPerStepSOL> <intervalMinutes> [totalBudgetSOL]'));
    }
    const params: Record<string, number | string> = { token, amountUiPerStep: amount, intervalSec: Math.round(interval * 60) };
    if (total !== undefined && Number.isFinite(Number(total))) params.totalBudgetUi = Number(total);
    await ctx.reply(await runtime.startStrategy(ctx.from?.id ?? 0, 'dca', params));
  });

  bot.command('twap', async (ctx) => {
    const parts = arg(ctx).split(/\s+/).filter(Boolean);
    const [token, totalS, slicesS, minsS, side] = parts;
    const total = Number(totalS);
    const slices = Number(slicesS);
    const mins = Number(minsS);
    if (!token || !Number.isFinite(total) || total <= 0 || !Number.isFinite(slices) || slices < 1 || !Number.isFinite(mins) || mins <= 0) {
      return void (await ctx.reply('Usage: /twap <token> <totalSOL> <slices> <intervalMinutes> [buy|sell]'));
    }
    const params: Record<string, number | string> = {
      token,
      totalUi: total,
      slices: Math.round(slices),
      intervalSec: Math.round(mins * 60),
      side: side === 'sell' ? 'sell' : 'buy',
    };
    await ctx.reply(await runtime.startStrategy(ctx.from?.id ?? 0, 'twap', params));
  });

  bot.on('callback_query:data', async (ctx) => {
    const data = ctx.callbackQuery.data;
    const fromId = ctx.from?.id ?? 0;
    if (data.startsWith('cf:')) {
      await ctx.answerCallbackQuery({ text: 'Executing…' });
      try {
        await ctx.editMessageReplyMarkup();
      } catch {
        /* card may already be gone */
      }
      const out = await runtime.confirmTrade(data.slice(3), fromId);
      await ctx.reply((out.ok ? '✅ ' : '❌ ') + esc(out.text), { parse_mode: 'HTML' });
    } else if (data.startsWith('rj:')) {
      await runtime.rejectTrade(data.slice(3));
      await ctx.answerCallbackQuery({ text: 'Rejected' });
      try {
        await ctx.editMessageText('Trade rejected.');
      } catch {
        /* ignore */
      }
    } else {
      await ctx.answerCallbackQuery();
    }
  });

  // Free text → the agent loop: it can scan, check the wallet, and propose a trade.
  bot.on('message:text', async (ctx) => {
    if (ctx.message.text.startsWith('/')) return;
    const res = await runtime.agentTurn(ctx.from?.id ?? 0, ctx.message.text);
    if (res.text.trim().length > 0) await ctx.reply(esc(res.text));
    if (res.card && res.card.pendingId) {
      const keyboard = res.card.canConfirm
        ? new InlineKeyboard().text('✅ Confirm', `cf:${res.card.pendingId}`).text('❌ Reject', `rj:${res.card.pendingId}`)
        : undefined;
      await ctx.reply(esc(res.card.text), { parse_mode: 'HTML', reply_markup: keyboard });
    }
  });

  bot.catch((err) => {
    console.error('telegram error:', err.error instanceof Error ? err.error.message : err.error);
  });

  return bot;
}
