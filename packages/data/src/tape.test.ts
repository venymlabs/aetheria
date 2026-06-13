import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SignalsEngine } from './signals-engine';
import { type TapeTrade, TradeTape } from './tape';

const now = Date.now();
function trade(p: Partial<TapeTrade> & { solAmount: number; isBuy: boolean }): TapeTrade {
  return { mint: 'M', trader: `t${Math.round(p.solAmount * 1000)}-${p.isBuy}`, ts: now, ...p };
}

test('volume-weighted pressure diverges from count pressure under dust spam', () => {
  const tape = new TradeTape();
  // 5 tiny buys, 1 large sell.
  for (let i = 0; i < 5; i++) tape.addTrade(trade({ solAmount: 0.01, isBuy: true, trader: `b${i}` }));
  tape.addTrade(trade({ solAmount: 5, isBuy: false, trader: 's0' }));

  const s = tape.signals('M');
  assert.equal(s.trades, 6);
  assert.ok(s.buyPressurePct > 80, `count pressure ${s.buyPressurePct}`); // 5/6
  assert.ok(s.volumeWeightedBuyPressurePct < 5, `vw pressure ${s.volumeWeightedBuyPressurePct}`); // 0.05/5.05
  assert.equal(s.largestTradeSol, 5);
});

test('rug-heat flags the count/size divergence (distribution tell)', () => {
  const tape = new TradeTape();
  for (let i = 0; i < 5; i++) tape.addTrade(trade({ solAmount: 0.02, isBuy: true, trader: `b${i}` }));
  tape.addTrade(trade({ solAmount: 6, isBuy: false, trader: 's0' }));

  const heat = new SignalsEngine(tape).rugHeatScore('M');
  assert.ok(heat.score >= 40, `score ${heat.score}`);
  assert.ok(
    heat.reasons.some((r) => /sell SIZE dominates/i.test(r)),
    heat.reasons.join(' | '),
  );
});

test('window price change is computed from first→last priced trade', () => {
  const tape = new TradeTape();
  tape.addTrade(trade({ solAmount: 1, isBuy: true, ts: now - 2000, priceSol: 0.001 }));
  tape.addTrade(trade({ solAmount: 1, isBuy: true, ts: now - 1000, priceSol: 0.0012 }));
  const s = tape.signals('M');
  assert.ok(s.priceChangePct !== undefined);
  assert.ok(Math.abs((s.priceChangePct ?? 0) - 20) < 1e-6, `change ${s.priceChangePct}`); // +20%
  assert.equal(s.lastPriceSol, 0.0012);
});

test('empty / unseen mint yields a high illiquidity rug-heat', () => {
  const engine = new SignalsEngine(new TradeTape());
  const heat = engine.rugHeatScore('UNSEEN');
  assert.equal(heat.score, 60);
});

test('balanced healthy flow scores low', () => {
  const tape = new TradeTape();
  for (let i = 0; i < 8; i++) tape.addTrade(trade({ solAmount: 2 + i * 0.1, isBuy: true, trader: `b${i}` }));
  for (let i = 0; i < 7; i++) tape.addTrade(trade({ solAmount: 2 + i * 0.1, isBuy: false, trader: `s${i}` }));
  const heat = new SignalsEngine(tape).rugHeatScore('M');
  assert.ok(heat.score < 40, `score ${heat.score} reasons ${heat.reasons.join('|')}`);
});
