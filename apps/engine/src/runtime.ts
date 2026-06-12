import {
  type AetheriaConfig,
  applyPolicyOverrides,
  defaultPolicy,
  formatAmount,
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
} from '@aetheria/shared';
import { Keystore } from '@aetheria/vault';
import { LocalWallet } from '@aetheria/wallet';
import { KernelStore, Reconciler, type ReconcileSummary, systemClock, TradeGatewayImpl } from '@aetheria/kernel';
import { JupiterClient, MarketData, SelfRpcBroadcaster, SolanaRpc } from '@aetheria/integrations';
import { OpenAiCompatibleGateway } from '@aetheria/gateway';
import { scanTokenTool, shortMint, type SwapJupiterConfig, swapJupiterTool } from '@aetheria/tools';
import { loadPolicyOverrides, savePolicyOverrides } from './config';
import { isLikelyMint, KNOWN_MINTS } from './known-mints';
import { dbPath } from './paths';
import { systemPrompt } from './system-prompt';

const PENDING_TTL_MS = 120_000;

interface PendingTrade {
  readonly cfg: SwapJupiterConfig;
  readonly summary: string;
  readonly createdAt: number;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function makeLogger(): ToolLogger {
  return {
    info: (m) => console.log('[tool]', m),
    warn: (m) => console.warn('[tool]', m),
    error: (m) => console.error('[tool]', m),
    debug: () => {},
  };
}

/** The engine's implementation of TradingRuntime — all orchestration lives here. */
export class AetheriaRuntime implements TradingRuntime {
  readonly ownerIds: readonly number[];

  #home: string;
  #wallet: LocalWallet;
  #solana: SolanaRpc;
  #store: KernelStore;
  #reconciler: Reconciler;
  #llm: OpenAiCompatibleGateway;
  #toolCtx: ToolContext;
  #policyHolder: { current: PolicyConfig };
  #overrides: PolicyOverrides;
  #pending = new Map<string, PendingTrade>();

  constructor(cfg: AetheriaConfig, home: string, keystore: Keystore) {
    this.#home = home;
    this.ownerIds = cfg.telegram.ownerIds;
    this.#wallet = LocalWallet.fromKeystore(keystore);
    this.#solana = new SolanaRpc(cfg.rpcUrl);
    const jupiter = new JupiterClient({});
    const market = new MarketData({ birdeyeApiKey: cfg.birdeyeApiKey?.reveal() });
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
      services: { solana: this.#solana, jupiter, market },
      gateway,
      log: makeLogger(),
      signal: undefined,
    };
  }

  get walletAddress(): string {
    return this.#wallet.pubkey;
  }

  async recover(): Promise<ReconcileSummary> {
    return this.#reconciler.recover();
  }

  resolveMint(input: string): { mint: string; symbol: string } | null {
    const trimmed = input.trim();
    const known = KNOWN_MINTS[trimmed.toUpperCase()];
    if (known) return { mint: known, symbol: trimmed.toUpperCase() };
    if (isLikelyMint(trimmed)) return { mint: trimmed, symbol: shortMint(trimmed) };
    return null;
  }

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
    const cfg: SwapJupiterConfig = {
      inputMint: req.inputMint,
      outputMint: req.outputMint,
      amountUi: req.amountUi,
      slippageBps: req.slippageBps,
      inputProvenance: 'user',
      outputProvenance: 'user',
    };

    let preview;
    try {
      preview = await swapJupiterTool.simulate(this.#toolCtx, cfg);
    } catch (e) {
      return { pendingId: '', text: `Couldn't build a quote: ${errMsg(e)}`, canConfirm: false, warnings: [] };
    }
    if (!preview.intent) {
      return { pendingId: '', text: 'Quote produced no executable route.', canConfirm: false, warnings: [] };
    }

    // Ask the kernel for a dry-run verdict (guards + caps + simulation) without executing.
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
    this.#pending.set(pendingId, { cfg, summary: preview.summary, createdAt: systemClock.now() });

    const lines = [preview.summary];
    const bucket = quoteBucketFor(req.inputMint);
    if (bucket) {
      const caps = bucket === 'sol' ? p.capsSol : p.capsUsdc;
      const dec = bucket === 'sol' ? SOL_DECIMALS : USDC_DECIMALS;
      const left = caps.perDay - this.#store.usage(bucket, systemClock.now()).day;
      lines.push(`daily ${bucket.toUpperCase()} left: ${formatAmount(left < 0n ? 0n : left, dec)}`);
    }
    if (warnings.length) lines.push('', ...warnings.map((w) => `⚠ ${w}`));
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
          { role: 'system', content: systemPrompt(this.#wallet.pubkey) },
          { role: 'user', content: text },
        ],
        { maxTokens: 500 },
      );
      return completion.message.content || '(no response)';
    } catch (e) {
      return `LLM error: ${errMsg(e)}`;
    }
  }
}
