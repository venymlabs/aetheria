import WebSocket from 'ws';
import type { TapeTrade } from './tape';

/**
 * Live feed off PumpPortal's KEYLESS public WebSocket — no API key, no credits.
 * Subscribes to new-token launches on connect, lets callers stream per-token
 * trades, and maps each raw message into a clean `TapeTrade`. Resilient by
 * design: exponential-backoff reconnect, a stale-message watchdog, and a
 * never-throw message handler (bad frames are swallowed). It re-sends every
 * active subscription on each (re)connect so a drop is transparent to callers.
 */

const DEFAULT_URL = 'wss://pumpportal.fun/api/data';
const MAX_BACKOFF_MS = 30_000;
const STALE_TIMEOUT_MS = 60_000;

export interface PumpPortalOptions {
  url?: string;
  onTrade?: (t: TapeTrade) => void;
  onNewToken?: (mint: string, meta: unknown) => void;
}

/** Loose shape of an inbound frame — every field is optional/defensive. */
interface RawMessage {
  txType?: string;
  type?: string;
  mint?: string;
  solAmount?: number | string;
  sol_amount?: number | string;
  traderPublicKey?: string;
  trader?: string;
  price?: number | string;
  [k: string]: unknown;
}

export class PumpPortalWatcher {
  #url: string;
  #onTrade: ((t: TapeTrade) => void) | undefined;
  #onNewToken: ((mint: string, meta: unknown) => void) | undefined;

  #ws: WebSocket | null = null;
  #stopped = false;
  #attempt = 0;
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #staleTimer: ReturnType<typeof setInterval> | null = null;
  #lastMessageAt = 0;

  /** Mints we have an active per-token trade subscription for (replayed on reconnect). */
  #tokenSubs = new Set<string>();

  constructor(opts?: PumpPortalOptions) {
    this.#url = opts?.url ?? DEFAULT_URL;
    this.#onTrade = opts?.onTrade;
    this.#onNewToken = opts?.onNewToken;
  }

  /** Open the socket and begin streaming. Idempotent while already connected. */
  start(): void {
    this.#stopped = false;
    this.#connect();
  }

  /** Tear everything down: no more reconnects, watchdog cleared, socket closed. */
  stop(): void {
    this.#stopped = true;
    this.#clearReconnect();
    this.#clearWatchdog();
    if (this.#ws) {
      try {
        this.#ws.removeAllListeners();
        this.#ws.close();
      } catch {
        // ignore — socket may already be closing.
      }
      this.#ws = null;
    }
  }

  /** Subscribe to live trades for a mint. Safe to call before the socket opens. */
  subscribeTokenTrade(mint: string): void {
    this.#tokenSubs.add(mint);
    this.#send({ method: 'subscribeTokenTrade', keys: [mint] });
  }

  /** Stop receiving trades for a mint. */
  unsubscribeTokenTrade(mint: string): void {
    this.#tokenSubs.delete(mint);
    this.#send({ method: 'unsubscribeTokenTrade', keys: [mint] });
  }

  #connect(): void {
    if (this.#stopped) return;
    this.#clearReconnect();

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.#url);
    } catch {
      this.#scheduleReconnect();
      return;
    }
    this.#ws = ws;

    ws.on('open', () => {
      this.#attempt = 0;
      this.#lastMessageAt = Date.now();
      this.#startWatchdog();
      // Always (re)subscribe to new launches, then replay any per-token subs.
      this.#send({ method: 'subscribeNewToken' });
      for (const mint of this.#tokenSubs) {
        this.#send({ method: 'subscribeTokenTrade', keys: [mint] });
      }
    });

    ws.on('message', (data: WebSocket.RawData) => {
      this.#lastMessageAt = Date.now();
      this.#handleMessage(data);
    });

    ws.on('close', () => {
      this.#clearWatchdog();
      if (this.#ws === ws) this.#ws = null;
      this.#scheduleReconnect();
    });

    // Swallow errors — a 'close' follows and drives the reconnect.
    ws.on('error', () => {});
  }

  /** Parse + route a frame. Never throws: any bad shape is ignored. */
  #handleMessage(data: WebSocket.RawData): void {
    try {
      const text = typeof data === 'string' ? data : data.toString();
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object') return;
      const d = parsed as RawMessage;

      const kind = d.txType ?? d.type;
      const mint = typeof d.mint === 'string' ? d.mint : undefined;

      // Trade event: needs a buy/sell kind + a mint + a sol amount field.
      if ((kind === 'buy' || kind === 'sell') && mint && (d.solAmount !== undefined || d.sol_amount !== undefined)) {
        const priceRaw = d.price;
        const trade: TapeTrade = {
          mint,
          solAmount: Number(d.solAmount ?? d.sol_amount ?? 0),
          isBuy: kind === 'buy',
          trader: d.traderPublicKey ?? d.trader ?? '',
          ts: Date.now(),
          priceSol: priceRaw !== undefined && priceRaw !== null ? Number(priceRaw) : undefined,
        };
        this.#onTrade?.(trade);
        return;
      }

      // New-token launch event: carries a mint but no trade kind.
      if (mint && kind !== 'buy' && kind !== 'sell') {
        this.#onNewToken?.(mint, d);
      }
    } catch {
      // Bad frame — ignore by design.
    }
  }

  /** Send a JSON command if the socket is open; silently no-op otherwise. */
  #send(payload: unknown): void {
    const ws = this.#ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore — a reconnect will replay subscriptions.
    }
  }

  #scheduleReconnect(): void {
    if (this.#stopped || this.#reconnectTimer) return;
    // Exponential backoff with jitter, capped at MAX_BACKOFF_MS.
    const base = Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** this.#attempt);
    const delay = base / 2 + Math.random() * (base / 2);
    this.#attempt += 1;
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null;
      this.#connect();
    }, delay);
  }

  #clearReconnect(): void {
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }
  }

  /** Watchdog: if no frame arrives within STALE_TIMEOUT_MS, force a reconnect. */
  #startWatchdog(): void {
    this.#clearWatchdog();
    this.#staleTimer = setInterval(() => {
      if (this.#stopped) return;
      if (Date.now() - this.#lastMessageAt > STALE_TIMEOUT_MS) {
        const ws = this.#ws;
        this.#clearWatchdog();
        if (ws) {
          try {
            ws.terminate();
          } catch {
            // ignore — 'close' will fire and schedule the reconnect.
          }
        } else {
          this.#scheduleReconnect();
        }
      }
    }, STALE_TIMEOUT_MS / 2);
  }

  #clearWatchdog(): void {
    if (this.#staleTimer) {
      clearInterval(this.#staleTimer);
      this.#staleTimer = null;
    }
  }
}
