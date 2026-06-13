import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAmount, fromBaseUnits, quoteBucketFor, slippageBps, toBaseUnits, USDC_MINT, WSOL_MINT } from './money';

test('toBaseUnits parses decimals without float drift', () => {
  assert.equal(toBaseUnits(1, 9), 1_000_000_000n);
  assert.equal(toBaseUnits(0.5, 9), 500_000_000n);
  assert.equal(toBaseUnits('1.234567', 6), 1_234_567n);
  assert.equal(toBaseUnits(0.1, 9) + toBaseUnits(0.2, 9), 300_000_000n); // 0.1+0.2 exact, no 0.30000000004
});

test('toBaseUnits rejects junk / negatives / exponents', () => {
  assert.throws(() => toBaseUnits('-1', 9));
  assert.throws(() => toBaseUnits('1e3', 9));
  assert.throws(() => toBaseUnits('abc', 9));
});

test('fromBaseUnits round-trips and formats', () => {
  assert.equal(fromBaseUnits(1_500_000_000n, 9), 1.5);
  assert.equal(formatAmount(1_000_000_000n, 9), '1');
});

test('slippageBps measures shortfall, clamps non-positive expected', () => {
  assert.equal(slippageBps(10_000n, 9_950n), 50); // 0.5%
  assert.equal(slippageBps(10_000n, 10_000n), 0);
  assert.equal(slippageBps(0n, 5n), 0);
});

test('quoteBucketFor maps the input leg to its cap bucket', () => {
  assert.equal(quoteBucketFor(WSOL_MINT), 'sol');
  assert.equal(quoteBucketFor(USDC_MINT), 'usdc');
  assert.equal(quoteBucketFor('BonkMint11111111111111111111111111111111111'), null);
});
