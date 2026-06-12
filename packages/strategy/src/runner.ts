import { type SwapRequest, WSOL_MINT } from '@aetheria/shared';
import type { StrategyRow } from './store';
import { StrategyStore } from './store';

export interface StrategyExecutor {
  /** Execute a swap on behalf of a strategy (goes through the kernel — caps + arm still apply). */
  swap(req: SwapRequest, idempotencyKey: string): Promise<{ ok: boolean; text: string; signature?: string }>;
  /** Current price of a mint (USD or SOL — consistent with how strategies were created). Optional. */
  price?(mint: string): Promise<number | undefined>;
  /** Notify the owner (e.g. a Telegram message). Optional. */
  notify?(userId: number, text: string): Promise<void>;
}

const MAX_CONSECUTIVE_ERRORS = 3;
type Plan = SwapRequest | 'skip' | 'done';

function num(v: unknown, d = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}
function str(v: unknown, d = ''): string {
  return typeof v === 'string' ? v : d;
}

/**
 * The autonomous strategy runner. Ticks on an interval, executes due strategies
 * one at a time (single-writer), and auto-pauses a strategy after consecutive
 * errors. Every trade still passes the kernel chokepoint, so the input-leg daily
 * cap is the hard backstop on total autonomous spend.
 */
export class StrategyRunner {
  #store: StrategyStore;
  #exec: StrategyExecutor;
  #timer: ReturnType<typeof setInterval> | null = null;
  #tickMs: number;
  #running = false;

  constructor(store: StrategyStore, exec: StrategyExecutor, tickMs = 5000) {
    this.#store = store;
    this.#exec = exec;
    this.#tickMs = tickMs;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.tick(), this.#tickMs);
  }

  stop(): void {
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      const now = Date.now();
      for (const strat of this.#store.due(now)) {
        await this.#step(strat);
      }
    } finally {
      this.#running = false;
    }
  }

  async #step(strat: StrategyRow): Promise<void> {
    try {
      const plan = await this.#plan(strat);
      if (plan === 'done') {
        strat.status = 'done';
        this.#store.save(strat);
        await this.#notify(strat, `strategy ${strat.kind} complete.`);
        return;
      }
      if (plan === 'skip') {
        this.#reschedule(strat);
        this.#store.save(strat);
        return;
      }

      const idem = `strat_${strat.id}_${strat.runs}`;
      const res = await this.#exec.swap(plan, idem);
      strat.runs += 1;
      strat.lastRunAt = Date.now();
      if (res.ok) {
        strat.errors = 0;
        strat.lastError = null;
        this.#applyProgress(strat, plan);
        await this.#notify(strat, `${strat.kind}: ${res.text}`);
      } else {
        strat.errors += 1;
        strat.lastError = res.text;
        if (strat.errors >= MAX_CONSECUTIVE_ERRORS) {
          strat.status = 'paused';
          await this.#notify(strat, `strategy ${strat.kind} paused after ${strat.errors} errors: ${res.text}`);
        }
      }
      if (strat.status === 'active' && this.#isComplete(strat)) {
        strat.status = 'done';
        await this.#notify(strat, `strategy ${strat.kind} complete.`);
      }
      this.#reschedule(strat);
      this.#store.save(strat);
    } catch (e) {
      strat.errors += 1;
      strat.lastError = e instanceof Error ? e.message : String(e);
      if (strat.errors >= MAX_CONSECUTIVE_ERRORS) strat.status = 'paused';
      this.#reschedule(strat);
      this.#store.save(strat);
    }
  }

  async #plan(strat: StrategyRow): Promise<Plan> {
    const p = strat.params;
    switch (strat.kind) {
      case 'dca': {
        const token = str(p.token);
        const per = num(p.amountUiPerStep);
        const total = num(p.totalBudgetUi);
        const spent = num(p.spentUi);
        if (!token || per <= 0) return 'done';
        if (total > 0 && spent + per > total + 1e-9) return 'done';
        return { kind: 'buy', amountUi: per, inputMint: WSOL_MINT, outputMint: token, slippageBps: undefined };
      }
      case 'twap': {
        const token = str(p.token);
        const totalUi = num(p.totalUi);
        const slices = Math.max(1, Math.floor(num(p.slices, 1)));
        const done = Math.floor(num(p.doneSlices));
        const side = str(p.side, 'buy');
        if (!token || done >= slices) return 'done';
        const sliceUi = totalUi / slices;
        return side === 'sell'
          ? { kind: 'sell', amountUi: sliceUi, inputMint: token, outputMint: WSOL_MINT, slippageBps: undefined }
          : { kind: 'buy', amountUi: sliceUi, inputMint: WSOL_MINT, outputMint: token, slippageBps: undefined };
      }
      case 'trailing_stop': {
        const token = str(p.token);
        const dropPct = num(p.dropPct, 10);
        const sizeUi = num(p.sizeUi);
        if (!token || sizeUi <= 0 || !this.#exec.price) return 'skip';
        const price = await this.#exec.price(token);
        if (price === undefined) return 'skip';
        const peak = Math.max(num(p.peak, price), price);
        strat.params = { ...p, peak };
        if (price <= peak * (1 - dropPct / 100)) {
          return { kind: 'sell', amountUi: sizeUi, inputMint: token, outputMint: WSOL_MINT, slippageBps: undefined };
        }
        return 'skip';
      }
      case 'take_profit': {
        const token = str(p.token);
        const gainPct = num(p.gainPct, 50);
        const sizeUi = num(p.sizeUi);
        const entry = num(p.entryPrice);
        if (!token || sizeUi <= 0 || entry <= 0 || !this.#exec.price) return 'skip';
        const price = await this.#exec.price(token);
        if (price === undefined) return 'skip';
        if (price >= entry * (1 + gainPct / 100)) {
          return { kind: 'sell', amountUi: sizeUi, inputMint: token, outputMint: WSOL_MINT, slippageBps: undefined };
        }
        return 'skip';
      }
      default:
        return 'done';
    }
  }

  #applyProgress(strat: StrategyRow, action: SwapRequest): void {
    const p = strat.params;
    if (strat.kind === 'dca') strat.params = { ...p, spentUi: num(p.spentUi) + action.amountUi };
    else if (strat.kind === 'twap') strat.params = { ...p, doneSlices: Math.floor(num(p.doneSlices)) + 1 };
    else strat.status = 'done'; // trailing_stop / take_profit are one-shot exits
  }

  #isComplete(strat: StrategyRow): boolean {
    const p = strat.params;
    if (strat.kind === 'dca') {
      const total = num(p.totalBudgetUi);
      return total > 0 && num(p.spentUi) >= total - 1e-9;
    }
    if (strat.kind === 'twap') return Math.floor(num(p.doneSlices)) >= Math.max(1, Math.floor(num(p.slices, 1)));
    return false;
  }

  #reschedule(strat: StrategyRow): void {
    const intervalSec = Math.max(15, num(strat.params.intervalSec, 3600));
    strat.nextRunAt = Date.now() + intervalSec * 1000;
  }

  async #notify(strat: StrategyRow, text: string): Promise<void> {
    if (!this.#exec.notify) return;
    try {
      await this.#exec.notify(strat.userId, text);
    } catch {
      /* notification failures must not break the runner */
    }
  }
}
