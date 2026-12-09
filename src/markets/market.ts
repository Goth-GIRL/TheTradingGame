import { gameTime, GAME_DAY_MS } from '../clock';
import { gaussian } from './simulate';
import { simulateCandles, type Candle } from './history';
import type { Instrument, Quote } from './types';

/**
 * The game's market. Prices move on the game clock (so End Day and time away move them),
 * but they are built from real data:
 * - each price is pulled toward the latest real price (its "anchor"),
 * - the first time a real price arrives, the game price and its chart snap to it,
 * - volatility is measured from the real daily history when we have it,
 * - real daily candles become the chart's history before Day 1.
 */

export interface SymState {
  price: number;
  /** Latest real price (or the seed price until one arrives). */
  anchor: number;
  /** True once a real price has been seen. */
  real: boolean;
  /** Standard deviation of one game day's return. */
  vol: number;
  volFromReal: boolean;
  /** Whether real candles have been used as the pre-game history. */
  realHistory: boolean;
  /** One candle per game day, oldest first. `t` is the game-time start of the day. */
  candles: Candle[];
}

export interface MarketState {
  /** Game clock (clockNow) the market was last advanced to. */
  lastClock: number;
  syms: Record<string, SymState>;
}

/** How quickly prices drift back to the real price: half-life in game days. */
export const ANCHOR_HALF_LIFE_DAYS = 20;
const K = Math.LN2 / ANCHOR_HALF_LIFE_DAYS;
const MAX_CANDLES = 200;

export const CHART_INTERVALS = [
  { id: '1day', label: '1D', days: 1 },
  { id: '1week', label: '1W', days: 7 },
] as const;
export type ChartInterval = (typeof CHART_INTERVALS)[number]['id'];

export class GameMarket {
  readonly quotes = new Map<string, Quote>();
  state: MarketState;
  private readonly createdAt: number;
  private readonly byId: Map<string, Instrument>;
  private readonly rand: () => number;

  constructor(opts: {
    createdAt: number;
    clock: number;
    instruments: Instrument[];
    /** Starting prices (last real or seed) by symbol. */
    startPrices: Map<string, number>;
    saved?: MarketState;
    rand?: () => number;
  }) {
    this.createdAt = opts.createdAt;
    this.rand = opts.rand ?? Math.random;
    this.byId = new Map(opts.instruments.map((i) => [i.symbol, i]));
    this.state = opts.saved ?? { lastClock: opts.clock, syms: {} };
    for (const inst of opts.instruments) {
      if (this.state.syms[inst.symbol]) continue;
      const price = opts.startPrices.get(inst.symbol) ?? inst.seedPrice;
      this.state.syms[inst.symbol] = {
        price,
        anchor: price,
        real: false,
        vol: inst.dailyVol,
        volFromReal: false,
        realHistory: false,
        candles: this.retime(simulateCandles(inst, price, '1day', 0, 90), opts.clock),
      };
    }
    this.refreshQuotes();
  }

  /** Game-time start of the game day containing clock time `clock`. */
  private dayStartGame(clock: number) {
    const g = gameTime(clock, this.createdAt);
    return this.createdAt + Math.floor((g - this.createdAt) / GAME_DAY_MS) * GAME_DAY_MS;
  }

  /** Give candles consecutive game days ending with the day containing `clock`. */
  private retime(candles: Candle[], clock: number): Candle[] {
    const end = this.dayStartGame(clock);
    return candles.map((c, k) => ({ ...c, t: end - (candles.length - 1 - k) * GAME_DAY_MS }));
  }

  private refreshQuotes() {
    for (const [symbol, s] of Object.entries(this.state.syms)) {
      this.quotes.set(symbol, { symbol, price: s.price, source: s.real ? 'live' : 'simulated', updatedAt: this.state.lastClock });
    }
  }

  get(symbol: string) {
    return this.state.syms[symbol];
  }

  /** Take in the latest real prices. Snaps a symbol to reality the first time it sees one. */
  syncAnchors(real: Map<string, Quote>) {
    for (const [symbol, q] of real) {
      const s = this.state.syms[symbol];
      if (!s || q.source !== 'live') continue;
      s.anchor = q.price;
      if (!s.real) {
        const ratio = q.price / s.price;
        s.price = q.price;
        s.candles = s.candles.map((c) => ({ t: c.t, o: c.o * ratio, h: c.h * ratio, l: c.l * ratio, c: c.c * ratio }));
        s.real = true;
      }
    }
    this.refreshQuotes();
  }

  /** Use real daily candles: measure volatility, and (once) use them as the history before Day 1. */
  useRealHistory(symbol: string, real: Candle[]) {
    const s = this.state.syms[symbol];
    if (!s || real.length < 10) return;
    const rets: number[] = [];
    for (let k = 1; k < real.length; k++) rets.push(Math.log(real[k].c / real[k - 1].c));
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1));
    if (Number.isFinite(sd) && sd > 0) {
      s.vol = Math.min(0.15, Math.max(0.002, sd));
      s.volFromReal = true;
    }
    if (!s.realHistory) {
      const day1 = this.createdAt;
      const played = s.candles.filter((c) => c.t >= day1);
      // Join the real history onto the first played day (or the current price).
      const join = played[0]?.o ?? s.price;
      const ratio = join / real[real.length - 1].c;
      const back = real.map((c, k) => ({
        t: day1 - (real.length - k) * GAME_DAY_MS,
        o: c.o * ratio,
        h: c.h * ratio,
        l: c.l * ratio,
        c: c.c * ratio,
      }));
      s.candles = [...back, ...played].slice(-MAX_CANDLES);
      s.realHistory = true;
    }
  }

  /** One step of a mean-reverting walk (in log price) toward the anchor, over `days` game days. */
  private step(s: SymState, days: number) {
    if (days <= 0) return;
    const x = Math.log(s.price);
    const a = Math.log(s.anchor);
    const decay = Math.exp(-K * days);
    const sd = s.vol * Math.sqrt((1 - Math.exp(-2 * K * days)) / (2 * K));
    s.price = Math.exp(a + (x - a) * decay + sd * gaussian(this.rand));
  }

  private mark(s: SymState, gameMs: number, open: number) {
    const t = this.createdAt + Math.floor((gameMs - this.createdAt) / GAME_DAY_MS) * GAME_DAY_MS;
    const last = s.candles[s.candles.length - 1];
    if (last && last.t === t) {
      last.c = s.price;
      last.h = Math.max(last.h, s.price);
      last.l = Math.min(last.l, s.price);
    } else {
      s.candles.push({ t, o: open, h: Math.max(open, s.price), l: Math.min(open, s.price), c: s.price });
      if (s.candles.length > MAX_CANDLES) s.candles.splice(0, s.candles.length - MAX_CANDLES);
    }
  }

  /** Move every price forward to game clock `clock`, writing a candle for each game day crossed. */
  advance(clock: number) {
    let t = gameTime(this.state.lastClock, this.createdAt);
    const target = gameTime(clock, this.createdAt);
    if (target <= t) return;
    // A very long absence: jump most of it in one step, then draw the last year day by day.
    if (target - t > MAX_CANDLES * GAME_DAY_MS) {
      const jump = target - MAX_CANDLES * GAME_DAY_MS - t;
      for (const s of Object.values(this.state.syms)) this.step(s, jump / GAME_DAY_MS);
      t += jump;
    }
    while (t < target) {
      const nextDay = this.createdAt + (Math.floor((t - this.createdAt) / GAME_DAY_MS) + 1) * GAME_DAY_MS;
      const next = Math.min(target, nextDay);
      for (const s of Object.values(this.state.syms)) {
        const before = s.price;
        this.step(s, (next - t) / GAME_DAY_MS);
        // A new day's candle opens at the previous close.
        this.mark(s, next === nextDay ? next - 1 : next, before);
      }
      t = next;
    }
    // Landing exactly on a new day (End Day): open that day's candle now so the chart shows it.
    if ((target - this.createdAt) % GAME_DAY_MS === 0) {
      for (const s of Object.values(this.state.syms)) this.mark(s, target, s.price);
    }
    this.state.lastClock = clock;
    this.refreshQuotes();
  }

  /** Candles for the chart, ending at today. */
  candles(symbol: string, interval: ChartInterval, count = 90): Candle[] {
    const s = this.state.syms[symbol];
    if (!s) return [];
    if (interval === '1day') return s.candles.slice(-count);
    const weeks: Candle[] = [];
    for (const c of s.candles) {
      const wk = this.createdAt + Math.floor((c.t - this.createdAt) / (7 * GAME_DAY_MS)) * 7 * GAME_DAY_MS;
      const w = weeks[weeks.length - 1];
      if (w && w.t === wk) {
        w.h = Math.max(w.h, c.h);
        w.l = Math.min(w.l, c.l);
        w.c = c.c;
      } else weeks.push({ t: wk, o: c.o, h: c.h, l: c.l, c: c.c });
    }
    return weeks.slice(-count);
  }

  snapshot(): MarketState {
    return this.state;
  }

  instrument(symbol: string) {
    return this.byId.get(symbol);
  }
}
