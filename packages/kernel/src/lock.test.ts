import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LockHeldError, ProcessLock } from './lock';

function tmpLock(): string {
  return join(mkdtempSync(join(tmpdir(), 'aeth-lock-')), 'aetheria.lock');
}

test('acquire then release, then re-acquire works', () => {
  const path = tmpLock();
  const a = new ProcessLock(path);
  a.acquire();
  a.release();
  const b = new ProcessLock(path);
  b.acquire(); // free again
  b.release();
});

test('a second live holder is refused', () => {
  const path = tmpLock();
  const a = new ProcessLock(path);
  a.acquire();
  const b = new ProcessLock(path);
  assert.throws(() => b.acquire(), (e: unknown) => e instanceof LockHeldError);
  a.release();
});

test('a stale lock from a dead pid is reclaimed', () => {
  const path = tmpLock();
  // 2147483646 is a pid that will not exist; signal-0 probe reports it dead.
  writeFileSync(path, '2147483646\n');
  const lock = new ProcessLock(path);
  lock.acquire(); // reclaims the stale file rather than throwing
  lock.release();
});

test('release is idempotent and tolerates a missing file', () => {
  const path = tmpLock();
  const lock = new ProcessLock(path);
  lock.acquire();
  lock.release();
  rmSync(path, { force: true });
  assert.doesNotThrow(() => lock.release());
});
