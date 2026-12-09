import { describe, expect, it } from 'vitest';
import { CreditBudget } from '../src/markets/budget';
import { HistoryStore, parseSeries, simulateCandles } from '../src/markets/history';
import { bySymbol } from '../src/markets/instruments';
import type { Quote } from '../src/markets/types';
import { newGame } from '../src/state/game';
import { buy, sell, summarize } from '../src/trade/engine';

const quotes = (pairs: Record<string, number>) =>
  new Map<string, Quote>(
    Object.entries(pairs).map(([symbol, price]) => [symbol, { symbol, price, source: 'live', updatedAt: 0 }]),
  );

describe('trading', () => {
  it('buys with GBP, tracks value and sells for a profit', () => {
    const g = newGame();
    const q = quotes({ 'GBP/USD': 1.25, AAPL: 100 });
    buy(g, 'AAPL', 50, q);
    expect(g.cashGBP).toBe(50);
    expect(g.positions[0].units).toBeCloseTo(0.625); // £50 = $62.50 = 0.625 shares
    q.get('AAPL')!.price = 120;
    expect(summarize(g, q)).toMatchObject({ cashGBP: 50, equityGBP: 110 });
    expect(summarize(g, q).openPnlGBP).toBeCloseTo(10);
    expect(sell(g, g.positions[0].id, q)).toBe(60);
    expect(g.cashGBP).toBe(110);
    expect(g.closedPnlGBP).toBe(10);
    expect(g.positions).toHaveLength(0);
    expect(g.history.map((h) => h.kind)).toEqual(['open', 'close']);
  });

  it('accounts for currency moves', () => {
    const g = newGame();
    const q = quotes({ 'GBP/USD': 1.25, AAPL: 100 });
    buy(g, 'AAPL', 100, q);
    q.get('GBP/USD')!.price = 1.0; // pound weakens, dollar asset worth more in GBP
    expect(summarize(g, q).equityGBP).toBeCloseTo(125);
  });

  it('rejects bad orders', () => {
    const g = newGame();
    const q = quotes({ 'GBP/USD': 1.25, AAPL: 100 });
    expect(() => buy(g, 'AAPL', 0, q)).toThrow('Enter an amount');
    expect(() => buy(g, 'AAPL', 100.01, q)).toThrow('Not enough money');
    expect(() => sell(g, 'nope', q)).toThrow();
    expect(g.cashGBP).toBe(100);
  });

  it('lets you spend all your cash', () => {
    const g = newGame();
    buy(g, 'AAPL', 100, quotes({ 'GBP/USD': 1.25, AAPL: 100 }));
    expect(g.cashGBP).toBe(0);
  });
});

describe('history', () => {
  it('parses a time series newest-first into oldest-first candles', () => {
    const c = parseSeries({
      status: 'ok',
      values: [
        { datetime: '2026-12-08', open: '2', high: '3', low: '1', close: '2.5' },
        { datetime: '2026-12-07', open: '1', high: '2', low: '0.5', close: '2' },
      ],
    });
    expect(c.map((x) => x.c)).toEqual([2, 2.5]);
    expect(c[0].t).toBe(Date.UTC(2026, 11, 7));
  });

  it('simulates history that ends at the current price and is stable', () => {
    const inst = bySymbol.get('AAPL')!;
    const a = simulateCandles(inst, 200, '1day', 1e12);
    expect(a).toHaveLength(90);
    expect(a.at(-1)!.c).toBe(200);
    expect(a.every((c) => c.h >= Math.max(c.o, c.c) && c.l <= Math.min(c.o, c.c) && c.l > 0)).toBe(true);
    expect(simulateCandles(inst, 200, '1day', 1e12)).toEqual(a);
  });

  it('fetches live candles once, using one credit', async () => {
    let calls = 0;
    const budget = new CreditBudget();
    const store = new HistoryStore(budget, () => 'k', () => {
      calls++;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            status: 'ok',
            values: [
              { datetime: '2026-12-08', open: '2', high: '3', low: '1', close: '2.5' },
              { datetime: '2026-12-07', open: '1', high: '2', low: '0.5', close: '2' },
            ],
          }),
        ),
      );
    });
    const inst = bySymbol.get('AAPL')!;
    expect(store.get(inst, '1day', 5).source).toBe('simulated');
    expect(await store.refresh(inst, '1day')).toBe(true);
    expect(await store.refresh(inst, '1day')).toBe(false);
    expect(calls).toBe(1);
    expect(budget.usedToday).toBe(1);
    const live = store.get(inst, '1day', 5);
    expect(live.source).toBe('live');
    expect(live.candles.at(-1)).toMatchObject({ c: 5, h: 5 });
  });
});
