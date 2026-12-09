import type { BudgetState } from '../markets/budget';
import type { Quote } from '../markets/types';

export const SAVE_VERSION = 1;
export const STARTING_CASH = 100;

/** An open trade. Filled in by the Trade tab (step 2). */
export interface Position {
  id: string;
  symbol: string;
  units: number;
  /** Price per unit when opened, in the instrument's quote currency. */
  entryPrice: number;
  /** GBP paid to open. */
  costGBP: number;
  openedAt: number;
}

/** A bank or savings account. Filled in by the Bank tab (step 3). */
export interface BankAccount {
  id: string;
  name: string;
  kind: 'current' | 'savings';
  balanceGBP: number;
  /** Yearly interest rate, 0.04 = 4%. */
  annualRate: number;
  lastAccruedAt: number;
}

export interface HistoryEntry {
  at: number;
  kind: 'open' | 'close' | 'deposit' | 'withdraw' | 'interest';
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
  positions: Position[];
  accounts: BankAccount[];
  history: HistoryEntry[];
  settings: { apiKey: string };
  /** Last known prices so a reload doesn't start from seed prices. */
  quotes: Quote[];
  budget?: BudgetState;
}

export function newGame(now = Date.now()): GameState {
  return {
    version: SAVE_VERSION,
    createdAt: now,
    lastSavedAt: now,
    cashGBP: STARTING_CASH,
    closedPnlGBP: 0,
    positions: [],
    accounts: [],
    history: [],
    settings: { apiKey: '' },
    quotes: [],
  };
}
