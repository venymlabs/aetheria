import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryStore } from './store';

function freshStore(): MemoryStore {
  return new MemoryStore(':memory:');
}

test('relevantFacts ranks query-matching facts above unrelated ones', () => {
  const m = freshStore();
  m.addFact(1, 'user prefers to trade BONK with tight slippage');
  m.addFact(1, 'user is bullish on JUP for the long term');
  m.addFact(1, 'user dislikes leverage and never uses perps');

  const hits = m.relevantFacts(1, 'should I buy more BONK today?');
  assert.ok(hits.length > 0);
  assert.match(hits[0]!.text, /BONK/);
});

test('facts are strictly per-user (no cross-user bleed)', () => {
  const m = freshStore();
  m.addFact(1, 'user one likes WIF');
  m.addFact(2, 'user two likes POPCAT');
  const forOne = m.relevantFacts(1, 'WIF POPCAT');
  assert.ok(forOne.every((f) => /WIF/.test(f.text)));
  assert.equal(forOne.length, 1);
});

test('no lexical overlap falls back to recency, never empty', () => {
  const m = freshStore();
  m.addFact(1, 'user likes memecoins');
  const hits = m.relevantFacts(1, 'xylophone quarterly tax filing');
  assert.equal(hits.length, 1); // fell back rather than returning nothing
});

test('contextBlockFor renders a non-empty block when facts match', () => {
  const m = freshStore();
  m.addFact(1, 'user wallet risk tolerance is low');
  const block = m.contextBlockFor(1, 'what is my risk tolerance');
  assert.match(block, /risk tolerance/);
  assert.match(block, /Remembered about this user/);
});

test('empty store yields an empty context block', () => {
  const m = freshStore();
  assert.equal(m.contextBlockFor(1, 'anything'), '');
});
