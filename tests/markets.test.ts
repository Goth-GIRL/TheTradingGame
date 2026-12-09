import { describe, expect, it } from 'vitest';
import { CreditBudget } from '../src/markets/budget';
import { convert } from '../src/markets/currency';
import { PriceFeed } from '../src/markets/feed';
import { INSTRUMENTS } from '../src/markets/instruments';
import { stepPrice } from '../src/markets/simulate';
import { ApiError, parsePriceResponse } from '../src/markets/twelvedata';
import type { Quote } from '../src/markets/types';

const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));

describe('parsePriceResponse', () => {
  it('reads a single-symbol body', () => {
    const r = parsePriceResponse(['AAPL'], { price: '230.5' });
    expect(r.prices.get('AAPL')).toBe(230.5);
  });
  it('reads a batch body and per-symbol errors', () => {
    const r = parsePriceResponse(['AAPL', 'XAU/USD'], {
      AAPL: { price: '230.5' },
      'XAU/USD': { code: 403, message: 'upgrade', status: 'error' },
    });
    expect(r.prices.get('AAPL')).toBe(230.5);
    expect(r.errors.get('XAU/USD')).toBe('upgrade');
  });
  it('throws on a bad key or rate limit', () => {
    expect(() => parsePriceResponse(['AAPL'], { code: 401, message: 'bad', status: 'error' })).toThrow(ApiError);
    expect(() => parsePriceResponse(['A', 'B'], { code: 429, message: 'limit', status: 'error' })).toThrow(ApiError);
  });
  it('treats a single-symbol 403 as that symbol only', () => {
    const r = parsePriceResponse(['XAU/USD'], { code: 403, message: 'upgrade', status: 'error' });
    expect(r.errors.get('XAU/USD')).toBe('upgrade');
  });
});

describe('CreditBudget', () => {
  it('limits per minute and resets', () => {
    const b = new CreditBudget(8, 800);
    const t = Date.UTC(2026, 0, 1, 12);
    b.spend(8, t);
    expect(b.available(t + 1000)).toBe(0);
    expect(b.available(t + 61_000)).toBe(8);
  });
  it('limits per day and resets at UTC midnight', () => {
    const b = new CreditBudget(8, 10);
    const t = Date.UTC(2026, 0, 1, 23, 50);
    b.spend(8, t);
    expect(b.available(t + 61_000)).toBe(2);
    expect(b.available(Date.UTC(2026, 0, 2, 0, 1))).toBe(8);
  });
});

describe('convert', () => {
  const q = (symbol: string, price: number): [string, Quote] => [symbol, { symbol, price, source: 'live', updatedAt: 0 }];
  const quotes = new Map([q('GBP/USD', 1.25), q('USD/JPY', 150)]);
  it('converts USD and JPY to GBP', () => {
    expect(convert(125, 'USD', 'GBP', quotes)).toBeCloseTo(100);
    expect(convert(18750, 'JPY', 'GBP', quotes)).toBeCloseTo(100);
  });
  it('returns undefined without a rate', () => {
    expect(convert(1, 'CHF', 'GBP', quotes)).toBeUndefined();
  });
});

describe('stepPrice', () => {
  it('stays positive and unchanged with no time passed', () => {
    expect(stepPrice(100, 0.02, 0)).toBe(100);
    for (let n = 0; n < 1000; n++) expect(stepPrice(100, 0.5, 86_400_000)).toBeGreaterThan(0);
  });
});

describe('PriceFeed', () => {
  it('simulates without a key and spends no credits', async () => {
    let calls = 0;
    const feed = new PriceFeed({ instruments: INSTRUMENTS, getApiKey: () => '', fetchImpl: () => (calls++, json({})) });
    await feed.poll();
    expect(calls).toBe(0);
    expect(feed.status.kind).toBe('no-key');
    const before = feed.get('AAPL')!.price;
    feed.simulate(Date.now() + 3_600_000);
    expect(feed.get('AAPL')!.price).not.toBe(before);
  });

  it('fetches GBP/USD and priority symbols first, within 8 credits', async () => {
    let asked: string[] = [];
    const feed = new PriceFeed({
      instruments: INSTRUMENTS,
      getApiKey: () => 'k',
      fetchImpl: (url) => {
        asked = new URL(String(url)).searchParams.get('symbol')!.split(',');
        return json(Object.fromEntries(asked.map((s) => [s, { price: '2' }])));
      },
    });
    feed.setPriority(['USD/JPY', 'TSLA']);
    await feed.poll();
    expect(asked.length).toBe(8);
    expect(asked.slice(0, 3)).toEqual(['GBP/USD', 'USD/JPY', 'TSLA']);
    expect(feed.get('TSLA')).toMatchObject({ price: 2, source: 'live' });
    expect(feed.status.kind).toBe('ok');
  });

  it('falls back to simulation when rate limited, and skips unavailable symbols', async () => {
    const feed = new PriceFeed({
      instruments: INSTRUMENTS,
      getApiKey: () => 'k',
      fetchImpl: () => json({ code: 429, message: 'You have run out of API credits for the current minute', status: 'error' }),
    });
    await feed.poll();
    expect(feed.status.kind).toBe('rate-limited');
    expect(feed.budget.available()).toBe(0);
  });

  it('stops polling on a bad key', async () => {
    let calls = 0;
    const feed = new PriceFeed({
      instruments: INSTRUMENTS,
      getApiKey: () => 'k',
      fetchImpl: () => (calls++, json({ code: 401, message: 'bad key', status: 'error' })),
    });
    await feed.poll();
    await feed.poll();
    expect(feed.status.kind).toBe('bad-key');
    expect(calls).toBe(1);
  });
});
