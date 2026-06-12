/**
 * The trade tape — a per-mint ring buffer of recent on-chain trades plus the
 * pure, synchronous signal math computed over a trailing time window. No I/O,
 * no clock injection: callers feed trades in (each already stamped with `ts`),
 * and `signals()` reads `Date.now()` once to bound the window. Cheap to call on
 * every render / poll tick.
 */

/** A single buy or sell printed to the tape. `solAmount` is the SOL leg size. */
export interface TapeTrade {
  mint: string;
  solAmount: number;
  isBuy: boolean;
  trader: string;
  ts: number;
  /** Token price in SOL at the time of the fill, when the feed provides it. */
  priceSol?: number;
}

/** Windowed market-microstructure signals for one mint. */
export interface TokenSignals {
  mint: string;
  buys: number;
  sells: number;
  /** Buy SOL volume minus sell SOL volume over the window (positive = inflow). */
  netSolFlow: number;
  /** Total SOL traded (buys + sells) over the window. */
  volumeSol: number;
  uniqueBuyers: number;
  uniqueSellers: number;
  /** buys / (buys + sells) * 100; 0 when there are no trades. */
  buyPressurePct: number;
  /** Price (SOL) of the most recent trade in the window that carried one. */
  lastPriceSol?: number;
  /** Trade count in the window (buys + sells). */
  trades: number;
}

export class TradeTape {
  /** Newest-last per-mint ring buffers. */
  #byMint = new Map<string, TapeTrade[]>();
  #maxPerMint: number;

  constructor(maxPerMint = 500) {
    this.#maxPerMint = Math.max(1, Math.floor(maxPerMint));
  }

  /** Append a trade, evicting the oldest once a mint's buffer is over cap. */
  addTrade(t: TapeTrade): void {
    let buf = this.#byMint.get(t.mint);
    if (!buf) {
      buf = [];
      this.#byMint.set(t.mint, buf);
    }
    buf.push(t);
    // Drop from the front (oldest) until back under the cap.
    while (buf.length > this.#maxPerMint) buf.shift();
  }

  /** A copy of the current tape for a mint, oldest-first. Empty array if unseen. */
  trades(mint: string): TapeTrade[] {
    const buf = this.#byMint.get(mint);
    return buf ? buf.slice() : [];
  }

  /** Mints currently tracked on the tape. */
  mints(): string[] {
    return [...this.#byMint.keys()];
  }

  /**
   * Pure signal roll-up over the trailing `windowMs`. Trades with `ts` older
   * than the window are ignored; `lastPriceSol` reflects the most recent
   * in-window trade that carried a price.
   */
  signals(mint: string, windowMs = 300_000): TokenSignals {
    const buf = this.#byMint.get(mint);
    const cutoff = Date.now() - Math.max(0, windowMs);

    let buys = 0;
    let sells = 0;
    let buyVol = 0;
    let sellVol = 0;
    const buyers = new Set<string>();
    const sellers = new Set<string>();
    let lastPriceSol: number | undefined;
    let lastTs = -Infinity;

    if (buf) {
      for (const t of buf) {
        if (t.ts < cutoff) continue;
        if (t.isBuy) {
          buys += 1;
          buyVol += t.solAmount;
          if (t.trader) buyers.add(t.trader);
        } else {
          sells += 1;
          sellVol += t.solAmount;
          if (t.trader) sellers.add(t.trader);
        }
        // Track the newest in-window price (buffer is newest-last, but guard ts anyway).
        if (t.priceSol !== undefined && t.ts >= lastTs) {
          lastTs = t.ts;
          lastPriceSol = t.priceSol;
        }
      }
    }

    const trades = buys + sells;
    const buyPressurePct = trades > 0 ? (buys / trades) * 100 : 0;

    return {
      mint,
      buys,
      sells,
      netSolFlow: buyVol - sellVol,
      volumeSol: buyVol + sellVol,
      uniqueBuyers: buyers.size,
      uniqueSellers: sellers.size,
      buyPressurePct,
      lastPriceSol,
      trades,
    };
  }
}
