import type { BudgetState } from '../markets/budget';
import type { MarketState } from '../markets/market';
import type { Quote } from '../markets/types';

export const SAVE_VERSION = 1;
export const STARTING_CASH = 100;

/** An open trade. */
export interface Position {
  id: string;
  /** Bank account that paid for it; the sale goes back there. Unset = trading cash. */
  fundedFrom?: string;
  symbol: string;
  units: number;
  /** Price per unit when opened, in the instrument's quote currency. */
  entryPrice: number;
  /** GBP paid to open. */
  costGBP: number;
  openedAt: number;
}

/** A bank the player has set up. Holds accounts. */
export interface Bank {
  id: string;
  name: string;
  /** e.g. "20-45-17". Shared by all the bank's accounts, like a real branch. */
  sortCode: string;
  createdAt: number;
}

export type ProductId = 'current' | 'savings' | 'premium';

/** One line on an account statement. */
export interface Txn {
  at: number; // real ms
  text: string;
  amountGBP: number; // + money in, - money out
  balanceGBP: number; // balance after
}

/** A current or savings account at one of the player's banks. */
export interface BankAccount {
  id: string;
  bankId: string;
  product: ProductId;
  /** Player's name for the account, e.g. "Rainy day". */
  nickname: string;
  /** 8 digits, unique in the save. */
  accountNumber: string;
  /** Not rounded, so interest grows smoothly. Round when showing or withdrawing. */
  balanceGBP: number;
  /** Yearly interest (AER), 0.04 = 4%. */
  annualRate: number;
  openedAt: number; // real ms
  lastAccruedAt: number; // real ms
  /** Game day whose interest was last written to the statement. */
  lastPostedDay: number;
  unpostedInterestGBP: number;
  interestEarnedGBP: number;
  /** Newest last. Kept to the last 200 lines. */
  statement: Txn[];
}

export interface HistoryEntry {
  at: number;
  kind: 'open' | 'close' | 'transfer';
  text: string;
  amountGBP: number;
}

export interface GameState {
  version: number;
  createdAt: number;
  lastSavedAt: number;
  /** Trading cash in GBP. */
  cashGBP: number;
  /** Profit or loss banked from closed trades. */
  closedPnlGBP: number;
  /** Real ms added to the game clock by End Day. */
  clockOffsetMs: number;
  positions: Position[];
  banks: Bank[];
  accounts: BankAccount[];
  history: HistoryEntry[];
  settings: { apiKey: string };
  /** Last known prices so a reload doesn't start from seed prices. */
  quotes: Quote[];
  budget?: BudgetState;
  /** Game-time market prices and daily candles. */
  market?: MarketState;
}

export function newGame(now = Date.now()): GameState {
  return {
    version: SAVE_VERSION,
    createdAt: now,
    lastSavedAt: now,
    cashGBP: STARTING_CASH,
    closedPnlGBP: 0,
    clockOffsetMs: 0,
    positions: [],
    banks: [],
    accounts: [],
    history: [],
    settings: { apiKey: '' },
    quotes: [],
  };
}
