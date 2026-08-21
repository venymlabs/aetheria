/**
 * Agent-loop token benchmark against a live local model (AMD Lemonade / llama.cpp).
 *
 * Runs the SAME tasks through the agent loop in two configurations and reports
 * tokens / calls / latency / correctness, isolating the token-efficiency work:
 *   naive     — full transcript every step, reasoning ON, verbose specs+prompt
 *   efficient — sliding-window compaction, reasoning OFF, terse specs+prompt
 *
 * Mock tools return deterministic (sometimes long) payloads so the loop does real
 * multi-step tool-calling without a funded wallet or RPC. Tool *selection* still
 * comes from the real model, so this measures the real loop, not a simulation.
 *
 * Usage:
 *   npx tsx scripts/agent-bench.ts
 *   LEMONADE_URL=http://localhost:13305/api/v1 LEMONADE_MODEL=Qwen3.5-9B-GGUF npx tsx scripts/agent-bench.ts
 */
import { Secret, type ChatMessage, type LlmConfig, type LlmToolSpec } from '@aetheria/shared';
import { OpenAiCompatibleGateway } from '@aetheria/gateway';
import { AgentLoop, type SwapProposal, PROPOSE_SWAP_TOOL } from '@aetheria/agent';

const BASE_URL = process.env.LEMONADE_URL ?? 'http://localhost:13305/api/v1';
const MODEL = process.env.LEMONADE_MODEL ?? 'Qwen3.5-9B-GGUF';
const NO_THINK = { chat_template_kwargs: { enable_thinking: false } };

function gateway(): OpenAiCompatibleGateway {
  const cfg: LlmConfig = {
    provider: 'lemonade',
    apiKey: new Secret('local-no-key', 'llm'),
    model: MODEL,
    baseUrl: BASE_URL,
    perTurnTokenBudget: 200_000,
    perDayTokenBudget: 50_000_000,
  };
  return new OpenAiCompatibleGateway(cfg);
}

// ── Mock tools: deterministic, deliberately a bit verbose so truncation matters ──
const HOLDINGS = [
  'SOL 12.4821 ($2,981.45)', 'BONK 154,200,000 ($212.10)', 'WIF 842.20 ($1,930.42)',
  'JUP 5,120.0 ($4,300.10)', 'POPCAT 1,204.5 ($1,002.31)', 'PYTH 9,930.2 ($1,400.00)',
  'JTO 410.5 ($1,210.55)', 'RAY 220.0 ($980.20)', 'ORCA 88.0 ($310.00)', 'MEW 1.2M ($420.00)',
].join('\n');

const SCANS: Record<string, string> = {
  BONK: 'BONK Bonk1…BONK\nprice $0.0000138 24h +4.2%\nliquidity $9.8M vol24h $44M\nfdv $980M source birdeye\nrisk: minor flags — proceed carefully\n⚠ mint authority is still active (supply can be inflated)',
  WIF: 'WIF dogw…WIFw\nprice $2.29 24h -1.1%\nliquidity $22.4M vol24h $61M\nfdv $2.3B source birdeye\nrisk: no major flags in available data',
  JUP: 'JUP JUPy…JUPx\nprice $0.84 24h +0.4%\nliquidity $40.0M vol24h $30M\nfdv $1.2B source birdeye\nrisk: no major flags in available data',
};

function runReadTool(track: (n: string) => void) {
  return async (name: string, args: Record<string, unknown>): Promise<string> => {
    track(name);
    const mint = typeof args.mint === 'string' ? args.mint.toUpperCase() : '';
    switch (name) {
      case 'wallet_balance':
        return `Wallet 9xQe…aBcd\nSOL: 12.4821\n${HOLDINGS}`;
      case 'list_positions':
        return `Positions for 9xQe…aBcd\n${HOLDINGS}\n\napprox total: $14,747.13 (priced holdings only)`;
      case 'scan_token':
        return SCANS[mint] ?? `${mint || 'token'} unknown\nprice n/a\nrisk: holder concentration unavailable`;
      case 'token_signals':
        return `${mint || 'token'} · last 5m: 142 trades (54% buy vol / 61% by count) · vol 88.20 SOL · net +12.40 SOL · 33 buyers/19 sellers · px 0.0000138 SOL (+4%) · rug-heat 22/100 [WATCH] — modest buyer base`;
      case 'recent_trades':
        return 'confirmed · So11…1112→Bonk1…BONK · 4f3a9c2e…\nconfirmed · So11…1112→dogw…WIFw · 91be77aa…';
      case 'remember':
        return `noted: ${typeof args.fact === 'string' ? args.fact.slice(0, 80) : ''}`;
      default:
        return `unknown tool ${name}`;
    }
  };
}

async function proposeSwap(p: SwapProposal): Promise<{ card: null; text: string }> {
  return { card: null, text: `Quote: ${p.action} ${p.amount} ${p.token ?? `${p.inputToken}->${p.outputToken}`} · ~ready · tap Confirm.` };
}

// ── Two spec sets: verbose (naive) vs terse (efficient) ──
const VERBOSE_SPECS: LlmToolSpec[] = [
  { type: 'function', function: { name: 'wallet_balance', description: "Show the user's wallet SOL balance and raw SPL token holdings in full detail.", parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'list_positions', description: 'List every wallet holding valued in USD with an approximate total portfolio value.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'scan_token', description: 'Scan a Solana token by symbol or mint address: price, liquidity, volume, on-chain authorities, and a plain-language risk verdict.', parameters: { type: 'object', properties: { mint: { type: 'string', description: 'the token symbol (SOL/BONK/…) or full mint address' } }, required: ['mint'], additionalProperties: false } } },
  { type: 'function', function: { name: 'token_signals', description: 'Live trade-flow signals for a token from the local trade tape: size-weighted buy/sell pressure, SOL volume, and a rug-heat score.', parameters: { type: 'object', properties: { mint: { type: 'string', description: 'the token symbol or full mint address' } }, required: ['mint'], additionalProperties: false } } },
  { type: 'function', function: { name: 'recent_trades', description: "Show the wallet's most recent trades that the kernel executed, with state, signature, and amounts.", parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'remember', description: 'Store a durable fact about the user (a preference, a watchlist item, risk tolerance) for use in future conversation turns.', parameters: { type: 'object', properties: { fact: { type: 'string', description: 'a concise, durable fact about the user' } }, required: ['fact'], additionalProperties: false } } },
  { type: 'function', function: { name: 'propose_swap', description: 'Propose a trade for the user to CONFIRM. This does NOT execute — it shows the user a quote card with a Confirm button. Use for buy/sell/swap.', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['buy', 'sell', 'swap'] }, amount: { type: 'number', description: 'amount of the input asset (SOL for buy, the token for sell)' }, token: { type: 'string', description: 'token symbol or mint for buy/sell' }, inputToken: { type: 'string', description: 'input token for a swap' }, outputToken: { type: 'string', description: 'output token for a swap' } }, required: ['action', 'amount'], additionalProperties: false } } },
];

const TERSE_SPECS: LlmToolSpec[] = [
  { type: 'function', function: { name: 'wallet_balance', description: 'Wallet SOL + raw token holdings.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'list_positions', description: 'Holdings valued in USD + portfolio total.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'scan_token', description: 'Token price/liquidity/authorities/risk. mint = symbol or address.', parameters: { type: 'object', properties: { mint: { type: 'string' } }, required: ['mint'], additionalProperties: false } } },
  { type: 'function', function: { name: 'token_signals', description: 'Live buy/sell pressure + rug-heat. mint = symbol or address.', parameters: { type: 'object', properties: { mint: { type: 'string' } }, required: ['mint'], additionalProperties: false } } },
  { type: 'function', function: { name: 'recent_trades', description: 'Recent kernel-executed trades.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'remember', description: 'Store a durable user fact. arg: fact.', parameters: { type: 'object', properties: { fact: { type: 'string' } }, required: ['fact'], additionalProperties: false } } },
  PROPOSE_SWAP_TOOL,
];

const VERBOSE_PROMPT = [
  "You are Aetheria — a sharp, friendly Solana trading copilot living in the user's Telegram.",
  'The user\'s on-machine wallet is 9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin.',
  'You have tools: wallet_balance, list_positions, scan_token, token_signals, recent_trades, remember, propose_swap.',
  'Guidance: when the user asks to buy/sell/swap, call propose_swap (after scanning if useful). When they ask about a token, scan it and optionally check token_signals. Use remember when the user states a lasting preference. Keep replies short. Explain risks plainly. Symbols like SOL/USDC/BONK resolve automatically; otherwise use the mint address.',
  'Never claim a trade executed — you only ever propose. Never ask for a private key or seed phrase.',
].join('\n');

const TERSE_PROMPT = [
  'Aetheria — a Solana trading copilot in Telegram. Wallet 9xQe…VFin.',
  'Use tools to read state and to propose trades. You NEVER execute: the user taps Confirm and the kernel enforces caps + the arm switch.',
  'To buy/sell/swap, call propose_swap (scan first if useful). Be terse and concrete; explain risk plainly.',
  'Never claim a trade executed. Never ask for a private key or seed phrase.',
].join('\n');

interface TaskDef {
  readonly name: string;
  readonly prompt: string;
  readonly expectTools: string[];
}

const TASKS: TaskDef[] = [
  { name: 'balance', prompt: "What's my wallet balance?", expectTools: ['wallet_balance'] },
  { name: 'scan-one', prompt: 'Is BONK safe to ape? Check it.', expectTools: ['scan_token'] },
  { name: 'scan+signals', prompt: 'Check BONK — price, risk, and live trade pressure.', expectTools: ['scan_token', 'token_signals'] },
  { name: 'scan-three', prompt: 'Scan BONK, WIF, and JUP and tell me which looks safest.', expectTools: ['scan_token'] },
  { name: 'buy-flow', prompt: 'Scan BONK first, then if it looks ok set up a buy of 0.5 SOL of BONK.', expectTools: ['scan_token', 'propose_swap'] },
  { name: 'remember+balance', prompt: 'Remember that I only ape with 0.1 SOL max, then show my balance.', expectTools: ['remember', 'wallet_balance'] },
];

interface Cfg {
  readonly label: string;
  readonly specs: LlmToolSpec[];
  readonly prompt: string;
  readonly compact: boolean;
  readonly extra?: Record<string, unknown>;
}
const NAIVE: Cfg = { label: 'naive', specs: VERBOSE_SPECS, prompt: VERBOSE_PROMPT, compact: false, extra: undefined };
const EFFICIENT: Cfg = { label: 'efficient', specs: TERSE_SPECS, prompt: TERSE_PROMPT, compact: true, extra: NO_THINK };

interface Row {
  task: string;
  cfg: string;
  prompt: number;
  completion: number;
  total: number;
  calls: number;
  ms: number;
  tools: string;
  ok: boolean;
  answer: number;
  err?: string;
}

async function runOne(task: TaskDef, cfg: Cfg): Promise<Row> {
  const called: string[] = [];
  const loop = new AgentLoop({
    gateway: gateway(),
    systemPrompt: cfg.prompt,
    toolSpecs: cfg.specs,
    runReadTool: runReadTool((n) => called.push(n)),
    proposeSwap: async (p) => {
      called.push('propose_swap');
      return proposeSwap(p);
    },
    priorTurns: [],
    maxIterations: 6,
    maxTokensPerStep: 400,
    compact: cfg.compact,
    chatExtraBody: cfg.extra,
  });
  const t0 = Date.now();
  try {
    const res = await loop.run(task.prompt);
    const ms = Date.now() - t0;
    const u = res.usage ?? { promptTokens: 0, completionTokens: 0, totalTokens: 0, calls: 0 };
    const hit = task.expectTools.every((t) => called.includes(t));
    return {
      task: task.name,
      cfg: cfg.label,
      prompt: u.promptTokens,
      completion: u.completionTokens,
      total: u.totalTokens,
      calls: u.calls,
      ms,
      tools: [...new Set(called)].join(','),
      ok: hit && res.text.length > 0,
      answer: res.text.length,
    };
  } catch (e) {
    // A context-window overflow (naive config on a multi-tool task) lands here.
    return {
      task: task.name,
      cfg: cfg.label,
      prompt: 0,
      completion: 0,
      total: 0,
      calls: 0,
      ms: Date.now() - t0,
      tools: [...new Set(called)].join(','),
      ok: false,
      answer: 0,
      err: (e instanceof Error ? e.message : String(e)).slice(0, 80),
    };
  }
}

function pad(s: string | number, n: number): string {
  return String(s).padEnd(n);
}

async function main(): Promise<void> {
  console.log(`Agent-loop token bench · model ${MODEL} · ${BASE_URL}\n`);
  // Warm the KV cache / model so the first timing isn't an outlier.
  try {
    await gateway().chat([{ role: 'user', content: 'hi' } as ChatMessage], { maxTokens: 1, extraBody: NO_THINK });
  } catch {
    /* ignore warmup errors */
  }

  const rows: Row[] = [];
  for (const task of TASKS) {
    for (const cfg of [NAIVE, EFFICIENT]) {
      const row = await runOne(task, cfg);
      rows.push(row);
      console.log(
        `${pad(row.task, 18)} ${pad(row.cfg, 10)} tok=${pad(row.total, 6)} (p${pad(row.prompt, 5)} c${pad(row.completion, 4)}) calls=${pad(row.calls, 2)} ${pad(row.ms + 'ms', 8)} ok=${row.ok ? 'Y' : 'N'} [${row.tools}]${row.err ? ` ERR:${row.err}` : ''}`,
      );
    }
  }

  const sum = (cfg: string, k: keyof Row) => rows.filter((r) => r.cfg === cfg).reduce((n, r) => n + (r[k] as number), 0);
  const okCount = (cfg: string) => rows.filter((r) => r.cfg === cfg && r.ok).length;
  const nTot = sum('naive', 'total');
  const eTot = sum('efficient', 'total');
  const nComp = sum('naive', 'completion');
  const eComp = sum('efficient', 'completion');
  const nPrompt = sum('naive', 'prompt');
  const ePrompt = sum('efficient', 'prompt');
  const pct = (a: number, b: number) => (a === 0 ? '—' : `${(((a - b) / a) * 100).toFixed(1)}%`);

  console.log('\n── totals ──');
  console.log(`naive      total=${nTot}  prompt=${nPrompt}  completion=${nComp}  ok=${okCount('naive')}/${TASKS.length}`);
  console.log(`efficient  total=${eTot}  prompt=${ePrompt}  completion=${eComp}  ok=${okCount('efficient')}/${TASKS.length}`);
  console.log(`\nreduction  total=${pct(nTot, eTot)}  prompt=${pct(nPrompt, ePrompt)}  completion=${pct(nComp, eComp)}`);
  console.log(`efficient used ${eTot} vs naive ${nTot} tokens across ${TASKS.length} tasks.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
