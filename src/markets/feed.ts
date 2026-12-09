import { CreditBudget, type BudgetState } from './budget';
import { conversionPairs } from './currency';
import { stepPrice } from './simulate';
import { ApiError, fetchPrices } from './twelvedata';
import type { Instrument, Quote } from './types';

export type FeedStatus =
  | { kind: 'no-key' }
  | { kind: 'ok' }
  | { kind: 'rate-limited'; until: number }
  | { kind: 'daily-limit' }
  | { kind: 'bad-key'; message: string }
  | { kind: 'offline'; message: string };

export interface FeedOptions {
  instruments: Instrument[];
  getApiKey: () => string;
  savedQuotes?: Quote[];
  savedBudget?: BudgetState;
  fetchImpl?: typeof fetch;
  rand?: () => number;
  /** How long a held/viewed symbol's live price counts as fresh. */
  staleAfterMs?: number;
  /** How long any other symbol's live price counts as fresh (saves credits). */
  backgroundStaleAfterMs?: number;
}

/**
 * Keeps a price for every instrument.
 * - With an API key, it spends the free credits on the symbols that matter most
 *   (conversion rates, then held/viewed symbols, then the stalest of the rest).
 * - Anything without a live price, or when the API is unavailable, moves on a
 *   simulated random walk starting from its last known price.
 */
export class PriceFeed {
  readonly quotes = new Map<string, Quote>();
  readonly budget: CreditBudget;
  status: FeedStatus = { kind: 'no-key' };
  private priority: string[] = [];
  private listeners = new Set<() => void>();
  private readonly byId: Map<string, Instrument>;
  private readonly fetchImpl: typeof fetch;
  private readonly rand: () => number;
  private readonly staleAfterMs: number;
  private readonly backgroundStaleAfterMs: number;
  private inFlight = false;
  /** Symbols the API won't price on this key (e.g. paid plan only). Kept simulated. */
  readonly unavailable = new Map<string, string>();
  private readonly opts: FeedOptions;

  constructor(opts: FeedOptions) {
    this.opts = opts;
    this.byId = new Map(opts.instruments.map((x) => [x.symbol, x]));
    this.budget = new CreditBudget(8, 800, opts.savedBudget);
    this.fetchImpl = opts.fetchImpl ?? ((...a) => fetch(...a));
    this.rand = opts.rand ?? Math.random;
    this.staleAfterMs = opts.staleAfterMs ?? 60_000;
    this.backgroundStaleAfterMs = opts.backgroundStaleAfterMs ?? 5 * 60_000;
    const now = Date.now();
    for (const inst of opts.instruments) {
      const saved = opts.savedQuotes?.find((q) => q.symbol === inst.symbol);
      // Saved prices restart as simulated until a fresh live price arrives.
      this.quotes.set(inst.symbol, {
        symbol: inst.symbol,
        price: saved?.price ?? inst.seedPrice,
        source: 'simulated',
        updatedAt: saved?.updatedAt ?? now,
      });
    }
  }

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    for (const fn of this.listeners) fn();
  }

  /** Symbols the player is looking at or holding; refreshed first. */
  setPriority(symbols: string[]) {
    this.priority = symbols;
  }

  get(symbol: string) {
    return this.quotes.get(symbol);
  }

  /** Move every simulated price forward to `now`. */
  simulate(now = Date.now()) {
    for (const q of this.quotes.values()) {
      // Live prices hold still while the API is working; if it stops working
      // they carry on as a simulation from where they were.
      if (q.source === 'live' && this.status.kind === 'ok') continue;
      const inst = this.byId.get(q.symbol)!;
      q.price = stepPrice(q.price, inst.dailyVol, now - q.updatedAt, this.rand);
      q.source = 'simulated';
      q.updatedAt = now;
    }
    this.emit();
  }

  /** Pick which symbols to refresh with `credits` credits. */
  pickSymbols(credits: number, now = Date.now()): string[] {
    if (credits <= 0) return [];
    const wanted = new Set<string>();
    const add = (s: string, staleMs = this.staleAfterMs) => {
      const q = this.quotes.get(s);
      if (this.unavailable.has(s)) return;
      if (q && !(q.source === 'live' && now - q.updatedAt < staleMs)) wanted.add(s);
    };
    const prio = this.priority.filter((s) => this.byId.has(s));
    for (const s of prio) for (const p of conversionPairs(this.byId.get(s)!.quoteCurrency)) add(p);
    conversionPairs('USD').forEach(add);
    prio.forEach(add);
    [...this.quotes.values()]
      .filter((q) => !wanted.has(q.symbol))
      .sort((a, b) => (a.source === b.source ? a.updatedAt - b.updatedAt : a.source === 'simulated' ? -1 : 1))
      .forEach((q) => add(q.symbol, this.backgroundStaleAfterMs));
    return [...wanted].slice(0, credits);
  }

  /** Spend available credits on a refresh. Safe to call often. */
  async poll(now = Date.now()) {
    const key = this.opts.getApiKey().trim();
    if (!key) {
      this.status = { kind: 'no-key' };
      return;
    }
    if (this.status.kind === 'bad-key' || this.inFlight) return;
    const symbols = this.pickSymbols(this.budget.available(now), now);
    if (symbols.length === 0) {
      if (this.budget.usedToday >= this.budget.perDay) this.status = { kind: 'daily-limit' };
      return;
    }
    this.inFlight = true;
    this.budget.spend(symbols.length, now);
    try {
      const { prices, errors } = await fetchPrices(symbols, key, this.fetchImpl);
      for (const [sym, msg] of errors) this.unavailable.set(sym, msg);
      const t = Date.now();
      for (const [sym, price] of prices) {
        this.quotes.set(sym, { symbol: sym, price, source: 'live', updatedAt: t });
      }
      this.status = { kind: 'ok' };
    } catch (e) {
      if (e instanceof ApiError && e.isRateLimit) {
        // Twelve Data returns 429 for both limits; the message says which.
        if (/day|daily/i.test(e.message)) {
          this.budget.exhaustDay(now);
          this.status = { kind: 'daily-limit' };
        } else {
          this.budget.exhaustMinute(now);
          this.status = { kind: 'rate-limited', until: now + 60_000 };
        }
      } else if (e instanceof ApiError && e.isBadKey) {
        this.status = { kind: 'bad-key', message: e.message };
      } else {
        this.status = { kind: 'offline', message: e instanceof Error ? e.message : String(e) };
      }
    } finally {
      this.inFlight = false;
      this.emit();
    }
  }

  /** Call after the player changes their key. */
  resetKey() {
    this.status = { kind: 'no-key' };
    this.unavailable.clear();
  }

  snapshot(): Quote[] {
    return [...this.quotes.values()].map((q) => ({ ...q }));
  }
}
