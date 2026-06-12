import type { MarketDataClient, TokenSnapshot } from '@aetheria/shared';

interface BirdeyeData {
  symbol?: string;
  name?: string;
  decimals?: number;
  price?: number;
  liquidity?: number;
  v24hUSD?: number;
  priceChange24hPercent?: number;
  fdv?: number;
  mc?: number;
  top10HolderPercent?: number;
}

interface DexPair {
  chainId?: string;
  priceUsd?: string;
  liquidity?: { usd?: number };
  volume?: { h24?: number };
  priceChange?: { h24?: number };
  fdv?: number;
  baseToken?: { symbol?: string; name?: string };
}

function num(value: unknown): number | undefined {
  const n = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : undefined;
  return n !== undefined && Number.isFinite(n) ? n : undefined;
}

function notFound(mint: string, source: string): TokenSnapshot {
  return {
    mint,
    symbol: undefined,
    name: undefined,
    decimals: 0,
    priceUsd: undefined,
    liquidityUsd: undefined,
    volume24hUsd: undefined,
    priceChange24hPct: undefined,
    fdvUsd: undefined,
    top10HolderPct: undefined,
    isToken2022: false,
    source,
    warnings: ['token not found'],
  };
}

/** Token market data: Birdeye when a key is present, else DexScreener. Never throws on "not found". */
export class MarketData implements MarketDataClient {
  #birdeyeApiKey: string | undefined;

  constructor(opts?: { birdeyeApiKey?: string }) {
    this.#birdeyeApiKey = opts?.birdeyeApiKey;
  }

  async tokenSnapshot(mint: string): Promise<TokenSnapshot> {
    if (this.#birdeyeApiKey) {
      try {
        return await this.#birdeye(mint);
      } catch {
        // fall through to DexScreener
      }
    }
    return this.#dexscreener(mint);
  }

  async #birdeye(mint: string): Promise<TokenSnapshot> {
    const res = await fetch(`https://public-api.birdeye.so/defi/token_overview?address=${mint}`, {
      headers: { 'X-API-KEY': this.#birdeyeApiKey ?? '', 'x-chain': 'solana' },
    });
    if (!res.ok) throw new Error(`birdeye ${res.status}`);
    const j = (await res.json()) as { data?: BirdeyeData };
    const d = j.data;
    if (!d) throw new Error('birdeye empty');
    return {
      mint,
      symbol: d.symbol,
      name: d.name,
      decimals: d.decimals ?? 0,
      priceUsd: num(d.price),
      liquidityUsd: num(d.liquidity),
      volume24hUsd: num(d.v24hUSD),
      priceChange24hPct: num(d.priceChange24hPercent),
      fdvUsd: num(d.fdv ?? d.mc),
      top10HolderPct: num(d.top10HolderPercent),
      isToken2022: false,
      source: 'birdeye',
      warnings: [],
    };
  }

  async #dexscreener(mint: string): Promise<TokenSnapshot> {
    try {
      const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${mint}`);
      if (!res.ok) throw new Error(`dexscreener ${res.status}`);
      const j = (await res.json()) as { pairs?: DexPair[] };
      const pairs = (j.pairs ?? []).filter((p) => p.chainId === 'solana');
      if (pairs.length === 0) return notFound(mint, 'dexscreener');
      const best = pairs.reduce((a, b) => ((b.liquidity?.usd ?? 0) > (a.liquidity?.usd ?? 0) ? b : a));
      return {
        mint,
        symbol: best.baseToken?.symbol,
        name: best.baseToken?.name,
        decimals: 0,
        priceUsd: num(best.priceUsd),
        liquidityUsd: num(best.liquidity?.usd),
        volume24hUsd: num(best.volume?.h24),
        priceChange24hPct: num(best.priceChange?.h24),
        fdvUsd: num(best.fdv),
        top10HolderPct: undefined,
        isToken2022: false,
        source: 'dexscreener',
        warnings: [],
      };
    } catch {
      return notFound(mint, 'dexscreener');
    }
  }
}
