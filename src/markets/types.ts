export type Category = 'stocks' | 'forex' | 'commodities' | 'indices' | 'crypto';

export interface Instrument {
  /** Twelve Data symbol, also used as our id. */
  symbol: string;
  name: string;
  category: Category;
  /** Currency the price is quoted in. */
  quoteCurrency: string;
  /** Starting price for the simulator when we have never seen a live price. */
  seedPrice: number;
  /** Rough daily volatility used by the simulator (0.02 = 2%). */
  dailyVol: number;
}

export type PriceSource = 'live' | 'simulated';

export interface Quote {
  symbol: string;
  price: number;
  source: PriceSource;
  /** ms since epoch when this price was set. */
  updatedAt: number;
}
