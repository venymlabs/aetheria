import type { Clock } from '@aetheria/shared';

export const systemClock: Clock = { now: () => Date.now() };

/** A driveable clock for the selfcheck harness — lets invariants test time windows deterministically. */
export class ManualClock implements Clock {
  #t: number;
  constructor(startMs = 0) {
    this.#t = startMs;
  }
  now(): number {
    return this.#t;
  }
  advance(ms: number): void {
    this.#t += ms;
  }
  set(ms: number): void {
    this.#t = ms;
  }
}
