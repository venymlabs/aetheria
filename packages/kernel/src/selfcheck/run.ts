import {
  defaultPolicy,
  type LandMode,
  newIdempotencyKey,
  newTradeId,
  type PolicyConfig,
  type TradeIntent,
  WSOL_MINT,
} from '@aetheria/shared';
import { systemClock } from '../clock';
import { Reconciler } from '../reconciler';
import { KernelStore } from '../store';
import { TradeGatewayImpl } from '../trade-gateway';
import { MockBalances, MockBroadcaster, MockChain, MockConfirmer, MockMints, MockSimulator, MockWallet } from './mocks';

const BONK = 'BonkMint11111111111111111111111111111111111';

let failures = 0;
let total = 0;
function check(name: string, ok: boolean, detail = ''): void {
  const status = ok ? 'PASS' : 'FAIL';
  total += 1;
  if (!ok) failures += 1;
  // eslint-disable-next-line no-console
  console.log(`  [${status}] ${name}${detail ? ` — ${detail}` : ''}`);
}

interface EnvOpts {
  policy?: Partial<PolicyConfig>;
  token2022?: string[];
}

function makeEnv(opts: EnvOpts = {}) {
  const chain = new MockChain();
  const store = new KernelStore(':memory:');
  let policy: PolicyConfig = { ...defaultPolicy(), executionEnabled: true, ...opts.policy };
  const broadcaster = new MockBroadcaster(chain);
  const broadcasters: Record<LandMode, MockBroadcaster> = {
    'jupiter-ultra': broadcaster,
    'self-rpc': broadcaster,
  };
  const gateway = new TradeGatewayImpl({
    store,
    wallet: new MockWallet(),
    policy: () => policy,
    mints: new MockMints(opts.token2022),
    balances: new MockBalances(chain),
    simulator: new MockSimulator(chain),
    broadcasters,
    confirmer: new MockConfirmer(chain),
    clock: systemClock,
  });
  return {
    chain,
    store,
    gateway,
    clock: systemClock,
    setPolicy: (p: Partial<PolicyConfig>) => {
      policy = { ...policy, ...p };
    },
  };
}

function swapIntent(o: {
  inputAmount: bigint;
  inputMint?: string;
  outputMint?: string;
  outAmount?: bigint;
  slippageBps?: number;
  priorityFeeLamports?: number;
  inputProvenance?: TradeIntent['inputProvenance'];
  outputProvenance?: TradeIntent['outputProvenance'];
}): TradeIntent {
  const inputMint = o.inputMint ?? WSOL_MINT;
  const outputMint = o.outputMint ?? BONK;
  const outAmount = o.outAmount ?? o.inputAmount * 1000n;
  const slippageBps = o.slippageBps ?? 50;
  const minOutAmount = outAmount - (outAmount * BigInt(slippageBps)) / 10_000n;
  return {
    kind: 'swap',
    source: 'swap_jupiter',
    input: { mint: inputMint, amount: o.inputAmount, decimals: inputMint === WSOL_MINT ? 9 : 6 },
    output: { mint: outputMint, decimals: outputMint === WSOL_MINT ? 9 : 6 },
    inputProvenance: o.inputProvenance ?? 'user',
    outputProvenance: o.outputProvenance ?? 'user',
    unsignedTxBase64: 'AQAB',
    recentBlockhash: 'SoMeBlockHash1111111111111111111111111111111',
    lastValidBlockHeight: 1000,
    landMode: 'self-rpc',
    landHandle: undefined,
    priorityFeeLamports: o.priorityFeeLamports ?? 100_000,
    quote: {
      inAmount: o.inputAmount,
      outAmount,
      minOutAmount,
      priceImpactPct: 0.5,
      routeLabel: 'Mock',
      slippageBps,
      contextSlot: undefined,
    },
    summary: `swap ${o.inputAmount} ${inputMint} -> ${outputMint}`,
  };
}

const HALF_SOL = 500_000_000n;
const TWO_SOL = 2_000_000_000n;

async function run(): Promise<void> {
  console.log('Aetheria kernel selfcheck — driving the chokepoint over synthetic state\n');

  // 1. Happy path: a swap within caps confirms and consumes the cap.
  {
    const env = makeEnv();
    env.chain.balances.set(WSOL_MINT, TWO_SOL);
    env.chain.fill = { inMint: WSOL_MINT, inAmt: HALF_SOL, outMint: BONK, outAmt: 1_000_000n };
    const r = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL, outAmount: 1_000_000n }), {
      idempotencyKey: newIdempotencyKey(),
    });
    check('happy path confirms', r.state === 'confirmed' && !r.error, r.error?.code ?? r.state);
    check('happy path reports the real fill', r.fill?.outputDelta === 1_000_000n && r.fill?.inputDelta === -HALF_SOL);
    check('happy path consumes input-leg cap', env.store.usage('sol', env.clock.now()).day === HALF_SOL);
  }

  // 2. Per-trade cap: an oversized trade is refused and reserves nothing.
  {
    const env = makeEnv();
    env.chain.balances.set(WSOL_MINT, 100n * TWO_SOL);
    const r = await env.gateway.execute(swapIntent({ inputAmount: TWO_SOL }), { idempotencyKey: newIdempotencyKey() });
    check('per-trade cap rejects', r.error?.code === 'CAP_EXCEEDED', r.error?.code);
    check('rejected trade reserves nothing', env.store.usage('sol', env.clock.now()).day === 0n);
  }

  // 3. Idempotency: the same key cannot execute twice.
  {
    const env = makeEnv();
    env.chain.balances.set(WSOL_MINT, TWO_SOL);
    env.chain.fill = { inMint: WSOL_MINT, inAmt: HALF_SOL, outMint: BONK, outAmt: 1_000_000n };
    const key = newIdempotencyKey();
    const intent = swapIntent({ inputAmount: HALF_SOL, outAmount: 1_000_000n });
    const first = await env.gateway.execute(intent, { idempotencyKey: key });
    const second = await env.gateway.execute(intent, { idempotencyKey: key });
    check('first execution confirms', first.state === 'confirmed');
    check('duplicate key is refused', second.error?.code === 'DUPLICATE_INTENT', second.error?.code);
    check('duplicate does not double-spend the cap', env.store.usage('sol', env.clock.now()).day === HALF_SOL);
  }

  // 4. Slippage clamp.
  {
    const env = makeEnv();
    env.chain.balances.set(WSOL_MINT, TWO_SOL);
    const r = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL, slippageBps: 250 }), {
      idempotencyKey: newIdempotencyKey(),
    });
    check('slippage over the clamp is refused', r.error?.code === 'SLIPPAGE_EXCEEDED', r.error?.code);
  }

  // 5. Token-2022 detection.
  {
    const env = makeEnv({ token2022: [BONK] });
    env.chain.balances.set(WSOL_MINT, TWO_SOL);
    const r = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL }), { idempotencyKey: newIdempotencyKey() });
    check('token-2022 mint is refused', r.error?.code === 'TOKEN2022_UNSUPPORTED', r.error?.code);
  }

  // 6. Untrusted provenance requires explicit confirmation.
  {
    const env = makeEnv();
    env.chain.balances.set(WSOL_MINT, TWO_SOL);
    const intent = swapIntent({ inputAmount: HALF_SOL, outputProvenance: 'untrusted' });
    const noConfirm = await env.gateway.execute(intent, { idempotencyKey: newIdempotencyKey() });
    check('untrusted mint without confirmation is refused', noConfirm.error?.code === 'MINT_NOT_PINNED', noConfirm.error?.code);
    env.chain.fill = { inMint: WSOL_MINT, inAmt: HALF_SOL, outMint: BONK, outAmt: 1_000_000n };
    const confirmed = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL, outAmount: 1_000_000n, outputProvenance: 'untrusted' }), {
      idempotencyKey: newIdempotencyKey(),
      confirmedByUser: true,
    });
    check('untrusted mint WITH confirmation proceeds', confirmed.state === 'confirmed', confirmed.error?.code ?? confirmed.state);
  }

  // 7. Disarmed (executionEnabled = false) refuses live execution.
  {
    const env = makeEnv({ policy: { executionEnabled: false } });
    env.chain.balances.set(WSOL_MINT, TWO_SOL);
    const r = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL }), { idempotencyKey: newIdempotencyKey() });
    check('disarmed engine refuses to execute', r.error?.code === 'EXECUTION_DISABLED', r.error?.code);
  }

  // 8. Blockhash expiry is terminal AND releases the reservation.
  {
    const env = makeEnv();
    env.chain.balances.set(WSOL_MINT, TWO_SOL);
    env.chain.confirmStatus = 'expired';
    const r = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL }), { idempotencyKey: newIdempotencyKey() });
    check('expiry is reported as a timeout', r.error?.code === 'CONFIRM_TIMEOUT', r.error?.code);
    check('expiry releases the reservation', env.store.usage('sol', env.clock.now()).day === 0n);
  }

  // 9. Per-day cap accumulates across trades.
  {
    const env = makeEnv({ policy: { capsSol: { perTrade: HALF_SOL, perHour: TWO_SOL, perDay: 600_000_000n } } });
    env.chain.balances.set(WSOL_MINT, 100n * TWO_SOL);
    env.chain.fill = { inMint: WSOL_MINT, inAmt: HALF_SOL, outMint: BONK, outAmt: 1_000_000n };
    const first = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL, outAmount: 1_000_000n }), { idempotencyKey: newIdempotencyKey() });
    const second = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL, outAmount: 1_000_000n }), { idempotencyKey: newIdempotencyKey() });
    check('first trade within day cap confirms', first.state === 'confirmed', first.error?.code);
    check('second trade exceeding day cap is refused', second.error?.code === 'CAP_EXCEEDED', second.error?.code);
    check('day usage reflects only the consumed trade', env.store.usage('sol', env.clock.now()).day === HALF_SOL);
  }

  // 10. Concurrency: two intents racing one shared cap — exactly one wins, no double-count.
  {
    const env = makeEnv({ policy: { capsSol: { perTrade: HALF_SOL, perHour: TWO_SOL, perDay: 600_000_000n } } });
    env.chain.balances.set(WSOL_MINT, 100n * TWO_SOL);
    env.chain.fill = { inMint: WSOL_MINT, inAmt: HALF_SOL, outMint: BONK, outAmt: 1_000_000n };
    const a = env.gateway.execute(swapIntent({ inputAmount: HALF_SOL, outAmount: 1_000_000n }), { idempotencyKey: newIdempotencyKey() });
    const b = env.gateway.execute(swapIntent({ inputAmount: HALF_SOL, outAmount: 1_000_000n }), { idempotencyKey: newIdempotencyKey() });
    const [ra, rb] = await Promise.all([a, b]);
    const confirmed = [ra, rb].filter((r) => r.state === 'confirmed').length;
    const capped = [ra, rb].filter((r) => r.error?.code === 'CAP_EXCEEDED').length;
    check('concurrent race: exactly one trade confirms', confirmed === 1, `confirmed=${confirmed}`);
    check('concurrent race: the loser is cap-rejected', capped === 1, `capped=${capped}`);
    check('concurrent race: cap counted once (no double-spend)', env.store.usage('sol', env.clock.now()).day === HALF_SOL);
  }

  // 11. Simulation failure releases the reservation and never broadcasts.
  {
    const env = makeEnv();
    env.chain.balances.set(WSOL_MINT, TWO_SOL);
    env.chain.simOk = false;
    const r = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL }), { idempotencyKey: newIdempotencyKey() });
    check('failed simulation is refused', r.error?.code === 'SIMULATION_FAILED', r.error?.code);
    check('failed simulation releases the reservation', env.store.usage('sol', env.clock.now()).day === 0n);
  }

  // 12. Broadcast failure is terminal and releases the reservation.
  {
    const env = makeEnv();
    env.chain.balances.set(WSOL_MINT, TWO_SOL);
    env.chain.broadcastError = 'rpc send failed';
    const r = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL }), { idempotencyKey: newIdempotencyKey() });
    check('broadcast failure is reported', r.error?.code === 'BROADCAST_FAILED', r.error?.code);
    check('broadcast failure releases the reservation', env.store.usage('sol', env.clock.now()).day === 0n);
  }

  // 13. Partial fill: settles confirmed but flags the shortfall, still consuming the cap.
  {
    const env = makeEnv();
    env.chain.balances.set(WSOL_MINT, TWO_SOL);
    // minOut for outAmount 1_000_000 @ 50bps ≈ 995_000; deliver less.
    env.chain.fill = { inMint: WSOL_MINT, inAmt: HALF_SOL, outMint: BONK, outAmt: 900_000n };
    const r = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL, outAmount: 1_000_000n }), { idempotencyKey: newIdempotencyKey() });
    check('partial fill still confirms on-chain', r.state === 'confirmed', r.state);
    check('partial fill flags SETTLE_SHORTFALL', r.error?.code === 'SETTLE_SHORTFALL', r.error?.code);
    check('partial fill consumes the cap (spend happened)', env.store.usage('sol', env.clock.now()).day === HALF_SOL);
  }

  // 14. Priority-fee ceiling: absolute and bps-of-notional bounds are both enforced.
  {
    const env = makeEnv();
    env.chain.balances.set(WSOL_MINT, TWO_SOL);
    // Default ceiling is 0.005 SOL = 5_000_000 lamports; ask for 6_000_000.
    const overAbsolute = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL, priorityFeeLamports: 6_000_000 }), {
      idempotencyKey: newIdempotencyKey(),
    });
    check('priority fee over the absolute cap is refused', overAbsolute.error?.code === 'PRIORITY_FEE_EXCEEDED', overAbsolute.error?.code);
    // bps cap: 50bps of HALF_SOL (500_000_000) = 2_500_000; 3_000_000 is under absolute but over bps.
    const overBps = await env.gateway.execute(swapIntent({ inputAmount: HALF_SOL, priorityFeeLamports: 3_000_000 }), {
      idempotencyKey: newIdempotencyKey(),
    });
    check('priority fee over the bps-of-notional cap is refused', overBps.error?.code === 'PRIORITY_FEE_EXCEEDED', overBps.error?.code);
  }

  // 15. Reconciler: a crash-interrupted 'sent' trade is resolved ONCE, never re-signed.
  {
    // 15a. It actually confirmed on-chain → consume the reservation.
    const env = makeEnv();
    const reservationId = seedSentTrade(env.store, HALF_SOL);
    env.chain.confirmStatus = 'confirmed';
    const rec = new Reconciler({ store: env.store, confirmer: new MockConfirmer(env.chain), clock: env.clock });
    const summary = await rec.recover();
    check('reconciler confirms a landed sent-trade', summary.confirmed === 1 && summary.checked === 1, JSON.stringify(summary));
    check('reconciler consumes the cap for a confirmed trade', env.store.usage('sol', env.clock.now()).day === HALF_SOL);
    void reservationId;
  }
  {
    // 15b. It expired → release the reservation, mark terminal.
    const env = makeEnv();
    seedSentTrade(env.store, HALF_SOL);
    env.chain.confirmStatus = 'expired';
    const rec = new Reconciler({ store: env.store, confirmer: new MockConfirmer(env.chain), clock: env.clock });
    const summary = await rec.recover();
    check('reconciler fails an expired sent-trade', summary.failed === 1 && summary.checked === 1, JSON.stringify(summary));
    check('reconciler releases the cap for an expired trade', env.store.usage('sol', env.clock.now()).day === 0n);
  }

  console.log(`\n${total} checks · ${failures === 0 ? 'ALL INVARIANTS HELD ✓' : `${failures} INVARIANT(S) FAILED ✗`}`);
  if (failures > 0) process.exitCode = 1;
}

/** Seed a trade left in 'sent' (crash-interrupted, after broadcast) with a live reservation. */
function seedSentTrade(store: KernelStore, amount: bigint): string {
  const now = systemClock.now();
  const tradeId = newTradeId();
  const key = newIdempotencyKey();
  store.claimIdempotency(key, tradeId, now);
  const outcome = store.reserve({
    bucket: 'sol',
    amount,
    caps: { perTrade: amount, perHour: amount * 10n, perDay: amount * 10n },
    tradeId,
    now,
  });
  if (!outcome.ok) throw new Error('seed reservation failed');
  store.insertTrade(
    {
      id: tradeId,
      idempotencyKey: key,
      intentJson: '{}',
      inputMint: WSOL_MINT,
      outputMint: BONK,
      inputAmount: amount,
      lastValidBlockHeight: 1000,
      now,
    },
    outcome.reservationId,
  );
  store.persistSigned(tradeId, 'AQAB', `seedsig_${tradeId}`, now);
  store.setState(tradeId, 'sent', now);
  return outcome.reservationId;
}

run().catch((err) => {
  console.error('selfcheck crashed:', err);
  process.exitCode = 1;
});
