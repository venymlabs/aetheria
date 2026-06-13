import {
  type AetheriaConfig,
  type AgentTurnResult,
  applyPolicyOverrides,
  defaultPolicy,
  formatAmount,
  type LlmToolSpec,
  newId,
  newIdempotencyKey,
  type PolicyConfig,
  type PolicyOverrides,
  type PolicyView,
  type QuoteCard,
  quoteBucketFor,
  SOL_DECIMALS,
  type SwapRequest,
  type ToolContext,
  type ToolLogger,
  type TradeOutcome,
  type TradingRuntime,
  USDC_DECIMALS,
  type WalletView,
  WSOL_MINT,
} from '@aetheria/shared';
import type { Keystore } from '@aetheria/vault';
import { LocalWallet } from '@aetheria/wallet';
import { KernelStore, Reconciler, type ReconcileSummary, systemClock, TradeGatewayImpl } from '@aetheria/kernel';
import { JupiterClient, MarketData, SelfRpcBroadcaster, SolanaRpc } from '@aetheria/integrations';
import { OpenAiCompatibleGateway } from '@aetheria/gateway';
import {
  listPositionsTool,
  scanTokenTool,
  shortMint,
  type SwapJupiterConfig,
  swapJupiterTool,
  walletBalanceTool,
} from '@aetheria/tools';
import { AgentLoop, PROPOSE_SWAP_TOOL, type SwapProposal } from '@aetheria/agent';
import { MemoryStore } from '@aetheria/memory';
import { PumpPortalWatcher, SignalsEngine, TradeTape } from '@aetheria/data';
import { type StrategyExecutor, type StrategyKind, StrategyRunner, StrategyStore } from '@aetheria/strategy';
import { loadPolicyOverrides, savePolicyOverrides } from './config';
import { isLikelyMint, KNOWN_MINTS } from './known-mints';
import { dbPath, memoryDbPath, strategyDbPath } from './paths';
import { agentSystemPrompt } from './system-prompt';

const PENDING_TTL_MS = 120_000;
const STRATEGY_KINDS: readonly string[] = ['dca', 'twap', 'trailing_stop', 'take_profit'];

/** The functions the LLM agent may call. Reads are harmless; propose_swap only ever builds a confirm card. */
const AGENT_TOOL_SPECS: readonly LlmToolSpec[] = [
  {
    type: 'function',
    function: {
      name: 'wallet_balance',
      description: "Show the user's wallet SOL balance and raw SPL token holdings.",
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_positions',
      description: 'List wallet holdings valued in USD with an approximate portfolio total.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'scan_token',
      description: 'Scan a Solana token (symbol or mint): price, liquidity, volume, authorities, and a risk verdict.',
      parameters: {
        type: 'object',
        properties: { mint: { type: 'string', description: 'token symbol (SOL/BONK/…) or mint address' } },
        required: ['mint'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'token_signals',
      description: 'Live trade-flow signals for a token from the local tape: buy/sell pressure (size-weighted), volume, and rug-heat.',
      parameters: {
        type: 'object',
        properties: { mint: { type: 'string', description: 'token symbol or mint address' } },
        required: ['mint'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recent_trades',
      description: 'Show the wallet\'s most recent trades the kernel executed (state, signature, amounts).',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remember',
      description: 'Store a durable fact about the user (a preference, watchlist item, risk tolerance) for future turns.',
      parameters: {
        type: 'object',
        properties: { fact: { type: 'string', description: 'a concise, durable fact about the user' } },
        required: ['fact'],
        additionalProperties: false,
      },
    },
  },
  PROPOSE_SWAP_TOOL,
];

type Notifier = (userId: number, text: string) => Promise<void>;

interface PendingTrade {
  readonly cfg: SwapJupiterConfig;
  readonly createdAt: number;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function makeLogger(): ToolLogger {
  // stderr only — keeps stdout clean for the MCP stdio transport.
  return {
    info: (m) => console.error('[tool]', m),
    warn: (m) => console.error('[tool]', m),
    error: (m) => console.error('[tool]', m),
    debug: () => {},
  };
}

/** The engine's TradingRuntime: wires every package behind the kernel chokepoint. */
export class AetheriaRuntime implements TradingRuntime {
  readonly ownerIds: readonly number[];

  #home: string;
  #wallet: LocalWallet;
  #solana: SolanaRpc;
  #market: MarketData;
  #store: KernelStore;
  #reconciler: Reconciler;
  #llm: OpenAiCompatibleGateway;
  #toolCtx: ToolContext;
  #policyHolder: { current: PolicyConfig };
  #overrides: PolicyOverrides;
  #pending = new Map<string, PendingTrade>();

  #memory: MemoryStore;
  #tape: TradeTape;
  #watcher: PumpPortalWatcher;
  #signals: SignalsEngine;
  #strategyStore: StrategyStore;
  #strategyRunner: StrategyRunner;
  #notifier: Notifier | null = null;

  constructor(cfg: AetheriaConfig, home: string, keystore: Keystore) {
    this.#home = home;
    this.ownerIds = cfg.telegram.ownerIds;
    this.#wallet = LocalWallet.fromKeystore(keystore);
    this.#solana = new SolanaRpc(cfg.rpcUrl);
    const jupiter = new JupiterClient({});
    this.#market = new MarketData({ birdeyeApiKey: cfg.birdeyeApiKey?.reveal() });
    this.#store = new KernelStore(dbPath(home));

    this.#overrides = loadPolicyOverrides(home);
    this.#policyHolder = { current: applyPolicyOverrides(defaultPolicy(), this.#overrides) };

    const broadcaster = new SelfRpcBroadcaster(this.#solana);
    const gateway = new TradeGatewayImpl({
      store: this.#store,
      wallet: this.#wallet,
      policy: () => this.#policyHolder.current,
      mints: this.#solana,
      balances: this.#solana,
      simulator: this.#solana,
      broadcasters: { 'self-rpc': broadcaster, 'jupiter-ultra': broadcaster },
      confirmer: this.#solana,
      clock: systemClock,
    });
    this.#reconciler = new Reconciler({ store: this.#store, confirmer: this.#solana, clock: systemClock });
    this.#llm = new OpenAiCompatibleGateway(cfg.llm);
    this.#toolCtx = {
      ownerWallet: this.#wallet.pubkey,
      rpcUrl: cfg.rpcUrl,
      services: { solana: this.#solana, jupiter, market: this.#market },
      gateway,
      log: makeLogger(),
      signal: undefined,
    };

    this.#memory = new MemoryStore(memoryDbPath(home));
    this.#tape = new TradeTape();
    this.#watcher = new PumpPortalWatcher({ onTrade: (t) => this.#tape.addTrade(t) });
    this.#signals = new SignalsEngine(this.#tape);

    this.#strategyStore = new StrategyStore(strategyDbPath(home));
    const executor: StrategyExecutor = {
      swap: async (req, idempotencyKey) => {
        try {
          // Strategy mints are pinned by the user at creation (resolveMint), so they
          // carry 'watchlist' provenance — NOT a blanket confirmedByUser override.
          // If a strategy ever referenced an untrusted mint the kernel would block it,
          // exactly as it would for an unattended human-less trade.
          const res = await swapJupiterTool.execute(this.#toolCtx, this.#reqToCfg(req, 'watchlist'), {
            idempotencyKey,
            confirmedByUser: false,
          });
          return { ok: !res.isError, text: res.text };
        } catch (e) {
          return { ok: false, text: errMsg(e) };
        }
      },
      price: async (mint) => (await this.#market.tokenSnapshot(mint)).priceUsd,
      notify: async (userId, text) => {
        if (this.#notifier) await this.#notifier(userId, text);
      },
    };
    this.#strategyRunner = new StrategyRunner(this.#strategyStore, executor);
  }

  // ── lifecycle ──

  get walletAddress(): string {
    return this.#wallet.pubkey;
  }

  toolContext(): ToolContext {
    return this.#toolCtx;
  }

  setNotifier(fn: Notifier): void {
    this.#notifier = fn;
  }

  async recover(): Promise<ReconcileSummary> {
    return this.#reconciler.recover();
  }

  start(): void {
    this.#watcher.start();
    this.#strategyRunner.start();
  }

  stop(): void {
    this.#watcher.stop();
    this.#strategyRunner.stop();
  }

  // ── helpers ──

  #reqToCfg(req: SwapRequest, provenance: 'user' | 'watchlist' = 'user'): SwapJupiterConfig {
    return {
      inputMint: req.inputMint,
      outputMint: req.outputMint,
      amountUi: req.amountUi,
      slippageBps: req.slippageBps,
      inputProvenance: provenance,
      outputProvenance: provenance,
    };
  }

  resolveMint(input: string): { mint: string; symbol: string } | null {
    const trimmed = input.trim();
    const known = KNOWN_MINTS[trimmed.toUpperCase()];
    if (known) return { mint: known, symbol: trimmed.toUpperCase() };
    if (isLikelyMint(trimmed)) return { mint: trimmed, symbol: shortMint(trimmed) };
    return null;
  }

  // ── TradingRuntime ──

  async walletView(): Promise<WalletView> {
    const [solLamports, holdings] = await Promise.all([
      this.#solana.getSolLamports(this.#wallet.pubkey),
      this.#solana.getTokenHoldings(this.#wallet.pubkey),
    ]);
    return { address: this.#wallet.pubkey, solLamports, holdings };
  }

  async policyView(): Promise<PolicyView> {
    const p = this.#policyHolder.current;
    const now = systemClock.now();
    return {
      executionEnabled: p.executionEnabled,
      killSwitch: p.killSwitch,
      maxSlippageBps: p.maxSlippageBps,
      capsSol: p.capsSol,
      capsUsdc: p.capsUsdc,
      usedTodaySol: this.#store.usage('sol', now).day,
      usedTodayUsdc: this.#store.usage('usdc', now).day,
    };
  }

  async setExecutionEnabled(on: boolean): Promise<void> {
    this.#overrides = { ...this.#overrides, executionEnabled: on };
    if (on) this.#overrides.killSwitch = false;
    this.#applyOverrides();
  }

  async panic(): Promise<void> {
    this.#overrides = { ...this.#overrides, killSwitch: true, executionEnabled: false };
    this.#applyOverrides();
  }

  #applyOverrides(): void {
    this.#policyHolder.current = applyPolicyOverrides(defaultPolicy(), this.#overrides);
    savePolicyOverrides(this.#home, this.#overrides);
  }

  async quoteSwap(req: SwapRequest): Promise<QuoteCard> {
    const cfg = this.#reqToCfg(req);
    let preview;
    try {
      preview = await swapJupiterTool.simulate(this.#toolCtx, cfg);
    } catch (e) {
      return { pendingId: '', text: `Couldn't build a quote: ${errMsg(e)}`, canConfirm: false, warnings: [] };
    }
    if (!preview.intent) {
      return { pendingId: '', text: 'Quote produced no executable route.', canConfirm: false, warnings: [] };
    }

    const verdict = await this.#toolCtx.gateway.execute(preview.intent, {
      idempotencyKey: newIdempotencyKey(),
      dryRun: true,
      confirmedByUser: true,
    });

    const p = this.#policyHolder.current;
    const armed = p.executionEnabled && !p.killSwitch;
    const guardOk = !verdict.error;

    const warnings = [...preview.warnings];
    if (verdict.error) warnings.push(`kernel: ${verdict.error.code} — ${verdict.error.message}`);

    const pendingId = newId('pnd');
    this.#pending.set(pendingId, { cfg, createdAt: systemClock.now() });

    const lines = [preview.summary];
    const bucket = quoteBucketFor(req.inputMint);
    if (bucket) {
      const caps = bucket === 'sol' ? p.capsSol : p.capsUsdc;
      const dec = bucket === 'sol' ? SOL_DECIMALS : USDC_DECIMALS;
      const left = caps.perDay - this.#store.usage(bucket, systemClock.now()).day;
      lines.push(`daily ${bucket.toUpperCase()} left: ${formatAmount(left < 0n ? 0n : left, dec)}`);
    }
    if (warnings.length > 0) lines.push('', ...warnings.map((w) => `⚠ ${w}`));
    if (!armed) lines.push('', 'DRY-RUN — arm with /enable to execute.');
    else if (!guardOk) lines.push('', 'This trade would be blocked by the kernel (see above).');
    else lines.push('', 'Tap Confirm to execute. The quote refreshes at execution.');

    return { pendingId, text: lines.join('\n'), canConfirm: armed && guardOk, warnings };
  }

  async confirmTrade(pendingId: string, _byUserId: number): Promise<TradeOutcome> {
    const pending = this.#pending.get(pendingId);
    if (!pending || systemClock.now() - pending.createdAt > PENDING_TTL_MS) {
      this.#pending.delete(pendingId);
      return { ok: false, text: 'Quote expired — run the command again.', signature: undefined };
    }
    this.#pending.delete(pendingId);
    try {
      const res = await swapJupiterTool.execute(this.#toolCtx, pending.cfg, {
        idempotencyKey: newIdempotencyKey(),
        confirmedByUser: true,
      });
      const data = res.data as { signature?: string } | undefined;
      return { ok: !res.isError, text: res.text, signature: data?.signature };
    } catch (e) {
      return { ok: false, text: `Execution error: ${errMsg(e)}`, signature: undefined };
    }
  }

  async rejectTrade(pendingId: string): Promise<void> {
    this.#pending.delete(pendingId);
  }

  async scanToken(mint: string): Promise<string> {
    try {
      const res = await scanTokenTool.execute(this.#toolCtx, { mint }, { idempotencyKey: newIdempotencyKey() });
      return res.text;
    } catch (e) {
      return `Scan failed: ${errMsg(e)}`;
    }
  }

  async chat(_userId: number, text: string): Promise<string> {
    try {
      const completion = await this.#llm.chat(
        [
          { role: 'system', content: agentSystemPrompt(this.#wallet.pubkey) },
          { role: 'user', content: text },
        ],
        { maxTokens: 500 },
      );
      return completion.message.content || '(no response)';
    } catch (e) {
      return `LLM error: ${errMsg(e)}`;
    }
  }

  async agentTurn(userId: number, text: string): Promise<AgentTurnResult> {
    // Retrieval-augmented context: the facts most RELEVANT to this turn, not just the newest.
    const facts = this.#memory.contextBlockFor(userId, text);
    const system = agentSystemPrompt(this.#wallet.pubkey) + (facts ? `\n\n${facts}` : '');
    const loop = new AgentLoop({
      gateway: this.#llm,
      systemPrompt: system,
      toolSpecs: AGENT_TOOL_SPECS,
      priorTurns: this.#memory.recentTurns(userId, 6),
      runReadTool: (name, args) => this.#runReadTool(userId, name, args),
      proposeSwap: (p) => this.#proposeSwap(p),
    });
    let result: AgentTurnResult;
    try {
      result = await loop.run(text);
    } catch (e) {
      return { text: `Agent error: ${errMsg(e)}`, card: undefined };
    }
    this.#memory.addTurn(userId, 'user', text);
    this.#memory.addTurn(userId, 'assistant', result.text);
    return result;
  }

  async #runReadTool(userId: number, name: string, args: Record<string, unknown>): Promise<string> {
    switch (name) {
      case 'wallet_balance': {
        const res = await walletBalanceTool.execute(this.#toolCtx, {}, { idempotencyKey: newIdempotencyKey() });
        return res.text;
      }
      case 'list_positions': {
        const res = await listPositionsTool.execute(this.#toolCtx, {}, { idempotencyKey: newIdempotencyKey() });
        return res.text;
      }
      case 'scan_token': {
        const mint = this.#resolveArgMint(args);
        if (!mint) return 'no mint provided';
        const res = await scanTokenTool.execute(this.#toolCtx, { mint }, { idempotencyKey: newIdempotencyKey() });
        return res.text;
      }
      case 'token_signals': {
        const raw = typeof args.mint === 'string' ? args.mint : '';
        return this.signals(raw);
      }
      case 'recent_trades':
        return this.#recentTradesText();
      case 'remember': {
        const fact = typeof args.fact === 'string' ? args.fact.trim() : '';
        if (!fact) return 'nothing to remember';
        this.#memory.addFact(userId, fact.slice(0, 280), 'note');
        return `noted: ${fact.slice(0, 120)}`;
      }
      default:
        return `unknown tool ${name}`;
    }
  }

  #resolveArgMint(args: Record<string, unknown>): string {
    const raw = typeof args.mint === 'string' ? args.mint : '';
    return this.resolveMint(raw)?.mint ?? raw;
  }

  #recentTradesText(): string {
    const rows = this.#store.recentTrades(8);
    if (rows.length === 0) return 'no trades yet.';
    return rows
      .map((t) => {
        const sig = t.signature ? ` · ${t.signature.slice(0, 8)}…` : '';
        const err = t.error ? ` · ${t.error}` : '';
        return `${t.state} · ${shortMint(t.input_mint)}→${shortMint(t.output_mint)}${sig}${err}`;
      })
      .join('\n');
  }

  async #proposeSwap(p: SwapProposal): Promise<{ card: QuoteCard | null; text: string }> {
    let inputMint: string;
    let outputMint: string;
    if (p.action === 'buy') {
      const tok = this.resolveMint(p.token ?? '');
      if (!tok) return { card: null, text: `unknown token ${p.token ?? ''}` };
      inputMint = WSOL_MINT;
      outputMint = tok.mint;
    } else if (p.action === 'sell') {
      const tok = this.resolveMint(p.token ?? '');
      if (!tok) return { card: null, text: `unknown token ${p.token ?? ''}` };
      inputMint = tok.mint;
      outputMint = WSOL_MINT;
    } else {
      const inTok = this.resolveMint(p.inputToken ?? '');
      const outTok = this.resolveMint(p.outputToken ?? '');
      if (!inTok || !outTok) return { card: null, text: 'unknown token(s)' };
      inputMint = inTok.mint;
      outputMint = outTok.mint;
    }
    const req: SwapRequest = { kind: p.action, amountUi: p.amount, inputMint, outputMint, slippageBps: undefined };
    const card = await this.quoteSwap(req);
    return { card, text: card.text };
  }

  async signals(symbolOrMint: string): Promise<string> {
    const resolved = this.resolveMint(symbolOrMint);
    const mint = resolved?.mint ?? symbolOrMint.trim();
    if (!mint) return 'Provide a token mint or symbol.';
    this.#watcher.subscribeTokenTrade(mint);
    const summary = this.#signals.summary(mint);
    return summary && summary.trim().length > 0
      ? summary
      : `Now watching ${shortMint(mint)} — no trades captured yet. Try /signals again in ~30s.`;
  }

  async strategies(userId: number): Promise<string> {
    const list = this.#strategyStore.list(userId);
    if (list.length === 0) return 'No strategies yet. Create one with /dca or /twap.';
    return list
      .map(
        (s) =>
          `${s.id.slice(0, 8)} · ${s.kind} · ${s.status} · runs ${s.runs}` +
          (s.lastError ? ` · err: ${s.lastError.slice(0, 40)}` : ''),
      )
      .join('\n');
  }

  async startStrategy(userId: number, kind: string, params: Record<string, number | string>): Promise<string> {
    if (!STRATEGY_KINDS.includes(kind)) {
      return `Unknown strategy '${kind}'. Try: ${STRATEGY_KINDS.join(', ')}.`;
    }
    const p: Record<string, number | string> = { ...params };
    if (typeof p.token === 'string') {
      const r = this.resolveMint(p.token);
      if (!r) return `Unknown token '${p.token}'.`;
      p.token = r.mint;
    }
    if (kind === 'dca') p.spentUi = 0;
    if (kind === 'twap') p.doneSlices = 0;
    const row = this.#strategyStore.create(userId, kind as StrategyKind, p, systemClock.now());
    const armed = this.#policyHolder.current.executionEnabled && !this.#policyHolder.current.killSwitch;
    return (
      `Started ${kind} strategy ${row.id.slice(0, 8)}.` +
      (armed ? '' : ' Note: execution is DISARMED — /enable to let it trade (it pauses after repeated errors).')
    );
  }
}
