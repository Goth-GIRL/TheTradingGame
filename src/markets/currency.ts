import type { Quote } from './types';

/** Pairs used to turn each quote currency into US dollars. */
const USD_PER: Record<string, { pair: string; invert: boolean }> = {
  GBP: { pair: 'GBP/USD', invert: false },
  EUR: { pair: 'EUR/USD', invert: false },
  AUD: { pair: 'AUD/USD', invert: false },
  JPY: { pair: 'USD/JPY', invert: true },
  CHF: { pair: 'USD/CHF', invert: true },
};

/** Forex symbols the feed must keep fresh so it can convert a currency to GBP. */
export function conversionPairs(currency: string): string[] {
  const pairs = new Set<string>(['GBP/USD']);
  const c = USD_PER[currency];
  if (c) pairs.add(c.pair);
  return [...pairs];
}

function usdPer(currency: string, quotes: Map<string, Quote>): number | undefined {
  if (currency === 'USD') return 1;
  const c = USD_PER[currency];
  const q = c && quotes.get(c.pair);
  if (!q) return undefined;
  return c.invert ? 1 / q.price : q.price;
}

/** Convert an amount between currencies via USD. Returns undefined if a rate is missing. */
export function convert(
  amount: number,
  from: string,
  to: string,
  quotes: Map<string, Quote>,
): number | undefined {
  if (from === to) return amount;
  const a = usdPer(from, quotes);
  const b = usdPer(to, quotes);
  if (a === undefined || b === undefined) return undefined;
  return (amount * a) / b;
}
