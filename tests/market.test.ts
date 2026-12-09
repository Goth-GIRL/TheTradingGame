import { describe, expect, it } from 'vitest';
import { REAL_MS_PER_GAME_DAY } from '../src/clock';
import type { Candle } from '../src/markets/history';
import { INSTRUMENTS } from '../src/markets/instruments';
import { GameMarket } from '../src/markets/market';
import { seeded } from '../src/markets/history';
import type { Quote } from '../src/markets/types';

const T0 = Date.UTC(2026, 0, 1);
const DAY = REAL_MS_PER_GAME_DAY;

function make(rand = seeded('test')) {
  return new GameMarket({ createdAt: T0, clock: T0, instruments: INSTRUMENTS, startPrices: new Map([['AAPL', 200]]), rand });
}
const live = (symbol: string, price: number): Map<string, Quote> =>
  new Map([[symbol, { symbol, price, source: 'live', updatedAt: 0 }]]);

describe('GameMarket', () => {
  it('starts from given prices with 90 days of history', () => {
    const m = make();
    expect(m.quotes.get('AAPL')!.price).toBe(200);
    expect(m.quotes.get('AAPL')!.source).toBe('simulated');
    expect(m.candles('AAPL', '1day')).toHaveLength(90);
  });

  it('snaps to the first real price, chart included', () => {
    const m = make();
    m.syncAnchors(live('AAPL', 250));
    expect(m.get('AAPL').price).toBe(250);
    expect(m.candles('AAPL', '1day').at(-1)!.c).toBeCloseTo(250);
    expect(m.quotes.get('AAPL')!.source).toBe('live');
    // A later real price only moves the anchor, not the game price.
    m.syncAnchors(live('AAPL', 300));
    expect(m.get('AAPL')).toMatchObject({ price: 250, anchor: 300 });
  });

  it('moves prices on game time and writes one candle per game day', () => {
    const m = make();
    const before = m.candles('AAPL', '1day').length;
    m.advance(T0 + 5 * DAY);
    expect(m.candles('AAPL', '1day', 500).length).toBe(before + 5);
    expect(m.get('AAPL').price).not.toBe(200);
    const c = m.candles('AAPL', '1day', 500);
    expect(c.every((x) => x.h >= Math.max(x.o, x.c) - 1e-9 && x.l <= Math.min(x.o, x.c) + 1e-9)).toBe(true);
    // each day opens at the previous close
    expect(c.at(-1)!.o).toBeCloseTo(c.at(-2)!.c, 9);
  });

  it('is pulled toward the real price over time', () => {
    const near: number[] = [];
    for (let k = 0; k < 40; k++) {
      const m = make(seeded(`run${k}`));
      m.syncAnchors(live('AAPL', 100));
      m.get('AAPL').anchor = 150; // real price jumped
      m.advance(T0 + 200 * DAY);
      near.push(m.get('AAPL').price);
    }
    const avg = near.reduce((a, b) => a + b, 0) / near.length;
    expect(avg).toBeGreaterThan(130);
    expect(avg).toBeLessThan(170);
  });

  it('copes with a very long absence', () => {
    const m = make();
    m.advance(T0 + 5000 * DAY);
    expect(m.candles('AAPL', '1day', 1000).length).toBeLessThanOrEqual(200);
    expect(Number.isFinite(m.get('AAPL').price)).toBe(true);
  });

  it('uses real history for volatility and the backstory', () => {
    const m = make();
    const real: Candle[] = Array.from({ length: 30 }, (_, k) => {
      const p = 100 * (k % 2 ? 1.02 : 1);
      return { t: k, o: p, h: p, l: p, c: p };
    });
    m.useRealHistory('AAPL', real);
    const s = m.get('AAPL');
    expect(s.volFromReal).toBe(true);
    expect(s.vol).toBeGreaterThan(0.015);
    expect(s.realHistory).toBe(true);
    const c = m.candles('AAPL', '1day', 500);
    expect(c.slice(0, -1).every((x) => x.t < T0)).toBe(true); // real backstory before Day 1
    expect(c.at(-1)!.t).toBe(T0); // today's game candle kept
    expect(c.at(-1)!.c).toBeCloseTo(200);
  });

  it('aggregates weeks', () => {
    const m = make();
    m.advance(T0 + 14 * DAY);
    const w = m.candles('AAPL', '1week');
    expect(w.length).toBeGreaterThan(10);
    expect(w.at(-1)!.c).toBeCloseTo(m.get('AAPL').price);
  });
});
