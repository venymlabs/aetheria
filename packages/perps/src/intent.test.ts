import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultPolicy, isGuardError, USDC_MINT } from '@aetheria/shared';
import { staticGuards } from '@aetheria/kernel';
import { isPerpGuardError } from './errors';
import { assertPerpIntentShape, asTradeIntent, isOpeningKind, isReducingKind } from './intent';
import { usdc } from './testing/fake-venue';
import { BASELINE, testIntent } from './testing/fixtures';

test('the collateral IS the input leg — the amount the kernel caps on', () => {
  const i = testIntent();
  assert.equal(i.input.mint, USDC_MINT);
  assert.equal(i.input.amount, BASELINE.collateral);
  assert.equal(i.perp.collateral.amount, i.input.amount);
  assert.equal(i.perp.collateral.mint, i.input.mint);
});

test('notional is denominated in the input leg, not in USD floats', () => {
  const i = testIntent();
  assert.equal(i.perp.notional.mint, i.input.mint);
  assert.equal(i.perp.notional.amount, BASELINE.notional);
  assert.equal(typeof i.perp.notional.amount, 'bigint');
});

test('the quote encodes "no token output leg" so the swap-shaped min-out check is a no-op, not a false positive', () => {
  const i = testIntent();
  assert.equal(i.quote.inAmount, BASELINE.collateral);
  assert.equal(i.quote.outAmount, 0n);
  assert.equal(i.quote.minOutAmount, 0n);
  // The real fill bounds live on the perp leg, where a perp-aware settle can find them.
  assert.equal(i.perp.expectedBaseAmount, BASELINE.baseAmount);
  assert.ok(i.perp.minBaseAmount > 0n && i.perp.minBaseAmount < i.perp.expectedBaseAmount);
});

test('slippage survives onto the quote so the kernel clamp still applies', () => {
  assert.equal(testIntent({ slippageBps: 75 }).quote.slippageBps, 75);
});

test('the output leg is the collateral asset — a real, inspectable mint on both legs', () => {
  const i = testIntent();
  assert.equal(i.output.mint, USDC_MINT);
  assert.equal(i.output.decimals, i.input.decimals);
});

test('reduceOnly is derived from the kind, never taken on trust', () => {
  assert.equal(testIntent({ kind: 'perp_open' }).perp.reduceOnly, false);
  assert.equal(testIntent({ kind: 'perp_increase' }).perp.reduceOnly, false);
  assert.equal(testIntent({ kind: 'perp_reduce', side: 'short', collateral: usdc(0n) }).perp.reduceOnly, true);
  assert.equal(testIntent({ kind: 'perp_close', side: 'short', collateral: usdc(0n) }).perp.reduceOnly, true);

  assert.equal(isOpeningKind('perp_open'), true);
  assert.equal(isOpeningKind('perp_reduce'), false);
  assert.equal(isReducingKind('perp_close'), true);
  assert.equal(isReducingKind('perp_increase'), false);
});

test('the summary states the numbers a human needs to approve the trade', () => {
  const s = testIntent().summary;
  for (const fragment of ['SOL-PERP', 'long', 'margin', 'notional', 'entry', 'liq', 'funding', 'slippage']) {
    assert.ok(s.includes(fragment), `summary is missing '${fragment}': ${s}`);
  }
});

test('asTradeIntent keeps the perp leg on the object for the kernel journal', () => {
  const perp = testIntent();
  const trade = asTradeIntent(perp);
  assert.equal(trade.input.amount, perp.input.amount);
  assert.equal(trade.unsignedTxBase64, perp.unsignedTxBase64);
  assert.equal((trade as unknown as { perp: unknown }).perp, perp.perp);
});

/**
 * The load-bearing safety test.
 *
 * The kernel has not been taught about perps, so handing it a perp intent must
 * be a refusal — not an accidental execution. If someone wires this package into
 * the engine without also widening `IntentKind` and adding a perp branch to
 * `staticGuards`, nothing moves. This test fails loudly the moment that stops
 * being true, which is exactly when the wiring engineer needs to notice.
 */
test('the UNMODIFIED kernel refuses a perp intent — fail-closed by default', () => {
  const trade = asTradeIntent(testIntent());
  try {
    staticGuards(defaultPolicy(), trade, { dryRun: true, confirmedByUser: true });
    assert.fail('the kernel accepted a perp intent — the perps wiring is no longer fail-closed');
  } catch (err) {
    assert.ok(isGuardError(err));
    assert.equal(err.code, 'INVALID_INTENT');
    assert.match(err.message, /unsupported intent kind/);
  }
});

test('a perp intent that IS structurally sound still satisfies the kernel-facing fields', () => {
  const trade = asTradeIntent(testIntent());
  assert.ok(trade.unsignedTxBase64.length > 0);
  assert.ok(trade.recentBlockhash.length > 0);
  assert.ok(trade.lastValidBlockHeight > 0);
  assert.ok(trade.priorityFeeLamports >= 0);
  assert.equal(trade.landMode, 'self-rpc');
  assert.equal(trade.inputProvenance, 'user');
});

test('assertPerpIntentShape rejects non-objects and foreign kinds', () => {
  for (const junk of [null, undefined, 42, 'intent', []]) {
    assert.throws(() => assertPerpIntentShape(junk));
  }
  const swapish = { ...testIntent(), kind: 'swap' };
  try {
    assertPerpIntentShape(swapish);
    assert.fail('expected a refusal');
  } catch (err) {
    assert.ok(isPerpGuardError(err));
    assert.equal(err.perpCode, 'INVALID_PERP_INTENT');
  }
});

test('asTradeIntent refuses to bridge a malformed intent', () => {
  const broken = testIntent({ perp: { expectedBaseAmount: 0n } });
  assert.throws(() => asTradeIntent(broken));
});
