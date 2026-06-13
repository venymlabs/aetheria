import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type SwapRequest, WSOL_MINT } from '@aetheria/shared';
import { StrategyRunner } from './runner';
import { type StrategyKind, StrategyStore } from './store';

const TOKEN = 'BonkMint11111111111111111111111111111111111';

interface Captured {
  reqs: SwapRequest[];
}

function makeRunner(opts: { ok?: boolean; price?: () => number | undefined } = {}) {
  const store = new StrategyStore(':memory:');
  const cap: Captured = { reqs: [] };
  const runner = new StrategyRunner(
    store,
    {
      swap: async (req) => {
        cap.reqs.push(req);
        return opts.ok === false ? { ok: false, text: 'boom' } : { ok: true, text: 'ok', signature: 'sig' };
      },
      price: opts.price ? async () => opts.price!() : undefined,
    },
    10_000,
  );
  return { store, runner, cap };
}

function create(store: StrategyStore, kind: StrategyKind, params: Record<string, unknown>) {
  return store.create(1, kind, params, Date.now());
}

/** Force a strategy to be due again so a follow-up tick processes it. */
function forceDue(store: StrategyStore, id: string): void {
  const row = store.get(id)!;
  row.nextRunAt = Date.now() - 1000;
  store.save(row);
}

test('DCA buys each step and completes when the budget is spent', async () => {
  const { store, runner, cap } = makeRunner();
  const s = create(store, 'dca', { token: TOKEN, amountUiPerStep: 0.1, totalBudgetUi: 0.3, spentUi: 0, intervalSec: 15 });

  for (let i = 0; i < 5; i++) {
    forceDue(store, s.id);
    await runner.tick();
  }

  assert.equal(cap.reqs.length, 3, 'exactly 3 buys of 0.1 to spend 0.3');
  assert.ok(cap.reqs.every((r) => r.kind === 'buy' && r.inputMint === WSOL_MINT && r.outputMint === TOKEN));
  assert.equal(store.get(s.id)!.status, 'done');
});

test('TWAP fires `slices` times then completes', async () => {
  const { store, runner, cap } = makeRunner();
  const s = create(store, 'twap', { token: TOKEN, totalUi: 0.6, slices: 3, doneSlices: 0, side: 'buy', intervalSec: 15 });

  for (let i = 0; i < 5; i++) {
    forceDue(store, s.id);
    await runner.tick();
  }

  assert.equal(cap.reqs.length, 3);
  assert.ok(cap.reqs.every((r) => Math.abs(r.amountUi - 0.2) < 1e-9));
  assert.equal(store.get(s.id)!.status, 'done');
});

test('trailing_stop only sells once price falls through the trailing peak', async () => {
  let px = 1.0;
  const { store, runner, cap } = makeRunner({ price: () => px });
  const s = create(store, 'trailing_stop', { token: TOKEN, dropPct: 10, sizeUi: 5, intervalSec: 15 });

  forceDue(store, s.id);
  await runner.tick(); // px 1.0, peak 1.0 → no sell
  assert.equal(cap.reqs.length, 0);

  px = 0.85; // 15% below the 1.0 peak → sell
  forceDue(store, s.id);
  await runner.tick();
  assert.equal(cap.reqs.length, 1);
  assert.equal(cap.reqs[0]!.kind, 'sell');
  assert.equal(store.get(s.id)!.status, 'done');
});

test('take_profit sells once the gain target is hit', async () => {
  let px = 1.0;
  const { store, runner, cap } = makeRunner({ price: () => px });
  const s = create(store, 'take_profit', { token: TOKEN, gainPct: 50, sizeUi: 3, entryPrice: 1.0, intervalSec: 15 });

  forceDue(store, s.id);
  await runner.tick(); // +0% → hold
  assert.equal(cap.reqs.length, 0);

  px = 1.6; // +60% ≥ +50% → sell
  forceDue(store, s.id);
  await runner.tick();
  assert.equal(cap.reqs.length, 1);
  assert.equal(cap.reqs[0]!.kind, 'sell');
});

test('a strategy auto-pauses after repeated execution errors', async () => {
  const { store, runner } = makeRunner({ ok: false });
  const s = create(store, 'dca', { token: TOKEN, amountUiPerStep: 0.1, totalBudgetUi: 1, spentUi: 0, intervalSec: 15 });

  for (let i = 0; i < 3; i++) {
    forceDue(store, s.id);
    await runner.tick();
  }
  assert.equal(store.get(s.id)!.status, 'paused');
});
