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

/** A bank the player has set up. Holds accounts. */
export interface Bank {
  id: string;
  name: string;
  createdAt: number;
}

export type ProductId = 'current' | 'easy' | 'fixed30' | 'fixed365';

/** A current or savings account at one of the player's banks. */
export interface BankAccount {
  id: string;
  bankId: string;
  product: ProductId;
  /** Not rounded, so interest grows smoothly. Round when showing or withdrawing. */
  balanceGBP: number;
  /** Yearly interest (AER), 0.04 = 4%. Fixed when the account is opened. */
  annualRate: number;
  openedAt: number;
  lastAccruedAt: number;
  /** Fixed-term accounts only: when money can be taken out without losing interest. */
  maturesAt?: number;
  interestEarnedGBP: number;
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
  banks: Bank[];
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
    banks: [],
    accounts: [],
    history: [],
    settings: { apiKey: '' },
    quotes: [],
  };
}
