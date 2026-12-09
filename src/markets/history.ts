import { CreditBudget } from './budget';
import { gaussian } from './simulate';
import { ApiError } from './twelvedata';
import type { Instrument, PriceSource } from './types';

export interface Candle {
  t: number; // ms, candle open time
  o: number;
  h: number;
  l: number;
  c: number;
}

export type Interval = '1h' | '1day' | '1week';

export const INTERVALS: { id: Interval; label: string; ms: number }[] = [
  { id: '1h', label: '1H', ms: 3_600_000 },
  { id: '1day', label: '1D', ms: 86_400_000 },
  { id: '1week', label: '1W', ms: 7 * 86_400_000 },
];

export const CANDLE_COUNT = 90;

type SeriesBody = {
  status?: string;
  code?: number;
  message?: string;
  values?: { datetime: string; open: string; high: string; low: string; close: string }[];
};

export function parseSeries(body: SeriesBody): Candle[] {
  if (body.status === 'error' || !Array.isArray(body.values)) {
    throw new ApiError(body.message ?? 'No data', body.code ?? 0);
  }
  return body.values
    .map((v) => ({
      // Datetimes have no zone; treating them as UTC is close enough for a chart.
      t: Date.parse(v.datetime.length === 10 ? `${v.datetime}T00:00:00Z` : `${v.datetime.replace(' ', 'T')}Z`),
      o: Number(v.open),
      h: Number(v.high),
      l: Number(v.low),
      c: Number(v.close),
    }))
    .filter((c) => [c.t, c.o, c.h, c.l, c.c].every(Number.isFinite))
    .sort((a, b) => a.t - b.t);
}

export async function fetchCandles(
  symbol: string,
  interval: Interval,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Candle[]> {
  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=${interval}&outputsize=${CANDLE_COUNT}&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetchImpl(url);
  if (!res.ok) throw new ApiError(`HTTP ${res.status}`, res.status);
  return parseSeries((await res.json()) as SeriesBody);
}

/** Small seeded generator so a symbol's simulated history doesn't change on every redraw. */
export function seeded(seed: string) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

/** Make up a plausible history that ends at `endPrice`, walking backwards. */
export function simulateCandles(
  inst: Instrument,
  endPrice: number,
  interval: Interval,
  now = Date.now(),
  count = CANDLE_COUNT,
): Candle[] {
  const ms = INTERVALS.find((x) => x.id === interval)!.ms;
  const rand = seeded(`${inst.symbol}:${interval}`);
  const sigma = inst.dailyVol * Math.sqrt(ms / 86_400_000);
  const start = Math.floor(now / ms) * ms;
  const out: Candle[] = [];
  let close = endPrice;
  for (let k = 0; k < count; k++) {
    const open = close / Math.exp(sigma * gaussian(rand));
    const wiggle = () => Math.abs(gaussian(rand)) * sigma * 0.5;
    out.push({
      t: start - k * ms,
      o: open,
      c: close,
      h: Math.max(open, close) * (1 + wiggle()),
      l: Math.min(open, close) * (1 - wiggle()),
    });
    close = open;
  }
  return out.reverse();
}

interface Entry {
  candles: Candle[];
  source: PriceSource;
  fetchedAt: number;
}

/**
 * Caches chart history per symbol and interval. Fetching costs one credit from the
 * shared budget; without a key or credits it falls back to simulated candles.
 */
export class HistoryStore {
  private cache = new Map<string, Entry>();
  private pending = new Set<string>();
  private readonly budget: CreditBudget;
  private readonly getApiKey: () => string;
  private readonly fetchImpl: typeof fetch;

  constructor(budget: CreditBudget, getApiKey: () => string, fetchImpl?: typeof fetch) {
    this.budget = budget;
    this.getApiKey = getApiKey;
    this.fetchImpl = fetchImpl ?? ((...a) => fetch(...a));
  }

  /** Real candles fetched for a symbol, if any. */
  real(symbol: string, interval: Interval = '1day'): Candle[] | undefined {
    return this.cache.get(`${symbol}:${interval}`)?.candles;
  }

  /** Live candles if we have them, else simulated ones. Never waits. */
  get(inst: Instrument, interval: Interval, currentPrice: number): Entry {
    const live = this.cache.get(`${inst.symbol}:${interval}`);
    const base: Entry = live ?? {
      candles: simulateCandles(inst, currentPrice, interval),
      source: 'simulated',
      fetchedAt: 0,
    };
    // Stretch the latest candle to the current price so the chart moves with the feed.
    const candles = base.candles.slice();
    const last = candles.at(-1);
    if (last) {
      candles[candles.length - 1] = {
        ...last,
        c: currentPrice,
        h: Math.max(last.h, currentPrice),
        l: Math.min(last.l, currentPrice),
      };
    }
    return { ...base, candles };
  }

  /** Fetch live candles if missing or older than one candle. Resolves true if new data arrived. */
  async refresh(inst: Instrument, interval: Interval, now = Date.now()): Promise<boolean> {
    const key = `${inst.symbol}:${interval}`;
    const apiKey = this.getApiKey().trim();
    const ms = INTERVALS.find((x) => x.id === interval)!.ms;
    const have = this.cache.get(key);
    if (!apiKey || this.pending.has(key)) return false;
    if (have && now - have.fetchedAt < Math.min(ms, 3_600_000)) return false;
    if (this.budget.available(now) < 1) return false;
    this.pending.add(key);
    this.budget.spend(1, now);
    try {
      const candles = await fetchCandles(inst.symbol, interval, apiKey, this.fetchImpl);
      if (candles.length < 2) return false;
      this.cache.set(key, { candles, source: 'live', fetchedAt: now });
      return true;
    } catch {
      return false;
    } finally {
      this.pending.delete(key);
    }
  }
}
