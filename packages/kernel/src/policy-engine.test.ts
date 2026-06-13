import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultPolicy, isGuardError, type TradeIntent, WSOL_MINT } from '@aetheria/shared';
import { staticGuards } from './policy-engine';

const BONK = 'BonkMint11111111111111111111111111111111111';

function intent(over: Partial<TradeIntent> = {}): TradeIntent {
  const inputAmount = 500_000_000n; // 0.5 SOL
  const outAmount = 1_000_000n;
  return {
    kind: 'swap',
    source: 'swap_jupiter',
    input: { mint: WSOL_MINT, amount: inputAmount, decimals: 9 },
    output: { mint: BONK, decimals: 6 },
    inputProvenance: 'user',
    outputProvenance: 'user',
    unsignedTxBase64: 'AQAB',
    recentBlockhash: 'h',
    lastValidBlockHeight: 1000,
    landMode: 'self-rpc',
    landHandle: undefined,
    priorityFeeLamports: 100_000,
    quote: {
      inAmount: inputAmount,
      outAmount,
      minOutAmount: outAmount - (outAmount * 50n) / 10_000n,
      priceImpactPct: 0.1,
      routeLabel: 'Mock',
      slippageBps: 50,
      contextSlot: undefined,
    },
    summary: 's',
    ...over,
  };
}

const armed = { ...defaultPolicy(), executionEnabled: true };
const opts = { dryRun: false, confirmedByUser: false };

function codeOf(fn: () => void): string | undefined {
  try {
    fn();
    return undefined;
  } catch (e) {
    return isGuardError(e) ? e.code : 'NON_GUARD';
  }
}

test('a within-cap priority fee passes', () => {
  assert.doesNotThrow(() => staticGuards(armed, intent(), opts));
});

test('priority fee over the absolute lamport ceiling is refused', () => {
  assert.equal(codeOf(() => staticGuards(armed, intent({ priorityFeeLamports: 6_000_000 }), opts)), 'PRIORITY_FEE_EXCEEDED');
});

test('priority fee over the bps-of-notional ceiling is refused', () => {
  // 50bps of 0.5 SOL = 2_500_000 lamports; 3_000_000 is under absolute but over bps.
  assert.equal(codeOf(() => staticGuards(armed, intent({ priorityFeeLamports: 3_000_000 }), opts)), 'PRIORITY_FEE_EXCEEDED');
});

test('a negative or non-finite priority fee is refused', () => {
  assert.equal(codeOf(() => staticGuards(armed, intent({ priorityFeeLamports: -1 }), opts)), 'PRIORITY_FEE_INVALID');
  assert.equal(codeOf(() => staticGuards(armed, intent({ priorityFeeLamports: Number.NaN }), opts)), 'PRIORITY_FEE_INVALID');
});

test('untrusted provenance without confirmation is still refused (regression)', () => {
  assert.equal(codeOf(() => staticGuards(armed, intent({ outputProvenance: 'untrusted' }), opts)), 'MINT_NOT_PINNED');
});
