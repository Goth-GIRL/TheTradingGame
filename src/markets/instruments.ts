import type { Category, Instrument } from './types';

const i = (
  symbol: string,
  name: string,
  category: Category,
  seedPrice: number,
  dailyVol: number,
  quoteCurrency = 'USD',
): Instrument => ({ symbol, name, category, seedPrice, dailyVol, quoteCurrency });

/**
 * Starting catalogue. Twelve Data's free plan covers US stocks/ETFs, forex and crypto,
 * so indices and most commodities are traded through the ETFs that track them.
 * Gold and silver are quoted as forex-style pairs.
 */
export const INSTRUMENTS: Instrument[] = [
  i('AAPL', 'Apple', 'stocks', 230, 0.018),
  i('MSFT', 'Microsoft', 'stocks', 450, 0.016),
  i('NVDA', 'NVIDIA', 'stocks', 140, 0.03),
  i('AMZN', 'Amazon', 'stocks', 210, 0.02),
  i('TSLA', 'Tesla', 'stocks', 350, 0.035),
  i('GOOGL', 'Alphabet', 'stocks', 190, 0.018),
  i('META', 'Meta', 'stocks', 600, 0.022),

  i('GBP/USD', 'British Pound / US Dollar', 'forex', 1.3, 0.005),
  i('EUR/USD', 'Euro / US Dollar', 'forex', 1.08, 0.005),
  i('USD/JPY', 'US Dollar / Japanese Yen', 'forex', 150, 0.006, 'JPY'),
  i('AUD/USD', 'Australian Dollar / US Dollar', 'forex', 0.66, 0.006),
  i('USD/CHF', 'US Dollar / Swiss Franc', 'forex', 0.85, 0.005, 'CHF'),
  i('EUR/GBP', 'Euro / British Pound', 'forex', 0.84, 0.004, 'GBP'),

  i('XAU/USD', 'Gold', 'commodities', 2600, 0.01),
  i('XAG/USD', 'Silver', 'commodities', 30, 0.018),
  i('USO', 'Crude Oil (USO ETF)', 'commodities', 75, 0.02),
  i('UNG', 'Natural Gas (UNG ETF)', 'commodities', 15, 0.03),

  i('SPY', 'S&P 500 (SPY ETF)', 'indices', 600, 0.01),
  i('QQQ', 'Nasdaq 100 (QQQ ETF)', 'indices', 520, 0.013),
  i('DIA', 'Dow Jones (DIA ETF)', 'indices', 440, 0.009),
  i('IWM', 'Russell 2000 (IWM ETF)', 'indices', 225, 0.015),

  i('BTC/USD', 'Bitcoin', 'crypto', 95000, 0.03),
  i('ETH/USD', 'Ethereum', 'crypto', 3500, 0.04),
  i('SOL/USD', 'Solana', 'crypto', 200, 0.05),
  i('XRP/USD', 'XRP', 'crypto', 2, 0.05),
];

export const CATEGORIES: { id: Category; label: string }[] = [
  { id: 'stocks', label: 'Stocks' },
  { id: 'forex', label: 'Forex' },
  { id: 'commodities', label: 'Commodities' },
  { id: 'indices', label: 'Indices' },
  { id: 'crypto', label: 'Crypto' },
];

export const bySymbol = new Map(INSTRUMENTS.map((x) => [x.symbol, x]));
