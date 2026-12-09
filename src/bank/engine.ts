import type { BankAccount, GameState, ProductId } from '../state/game';

const DAY = 86_400_000;
const YEAR = 365 * DAY;

export interface Product {
  id: ProductId;
  name: string;
  /** AER, 0.04 = 4%. */
  rate: number;
  termDays?: number;
  blurb: string;
}

/** Account types any bank offers. Rates are roughly UK high-street levels. */
export const PRODUCTS: Product[] = [
  { id: 'current', name: 'Current account', rate: 0.01, blurb: 'Move money in and out any time.' },
  { id: 'easy', name: 'Easy-access saver', rate: 0.035, blurb: 'Better interest, still withdraw any time.' },
  {
    id: 'fixed30',
    name: '30-day fixed saver',
    rate: 0.045,
    termDays: 30,
    blurb: 'Locked for 30 days. Withdraw early and you lose the interest earned.',
  },
  {
    id: 'fixed365',
    name: '1-year fixed saver',
    rate: 0.05,
    termDays: 365,
    blurb: 'Best rate, locked for a year. Withdraw early and you lose the interest earned.',
  },
];

export const productById = new Map(PRODUCTS.map((p) => [p.id, p]));

const pennies = (n: number) => Math.round(n * 100) / 100;
let idCounter = 0;
const newId = (now: number) => `${now.toString(36)}-b${(idCounter++).toString(36)}`;

/** Add interest up to `now`, compounding continuously at the account's AER. */
export function accrue(acc: BankAccount, now = Date.now()) {
  const dt = now - acc.lastAccruedAt;
  if (dt <= 0) return 0;
  const gained = acc.balanceGBP * ((1 + acc.annualRate) ** (dt / YEAR) - 1);
  acc.balanceGBP += gained;
  acc.interestEarnedGBP += gained;
  acc.lastAccruedAt = now;
  return gained;
}

/** Bring every account up to date. Returns total interest added (used for the "while you were away" summary). */
export function accrueAll(game: GameState, now = Date.now()) {
  return game.accounts.reduce((sum, a) => sum + accrue(a, now), 0);
}

export function bankTotalGBP(game: GameState) {
  return game.accounts.reduce((s, a) => s + a.balanceGBP, 0);
}

export function setUpBank(game: GameState, name: string, now = Date.now()) {
  const clean = name.trim().slice(0, 40);
  if (!clean) throw new Error('Give your bank a name.');
  if (game.banks.some((b) => b.name.toLowerCase() === clean.toLowerCase())) {
    throw new Error('You already have a bank with that name.');
  }
  const bank = { id: newId(now), name: clean, createdAt: now };
  game.banks.push(bank);
  return bank;
}

/** Open an account, funded from trading cash. Fixed savers must be funded when opened. */
export function openAccount(game: GameState, bankId: string, productId: ProductId, depositGBP: number, now = Date.now()) {
  const bank = game.banks.find((b) => b.id === bankId);
  const product = productById.get(productId);
  if (!bank || !product) throw new Error('Unknown bank or account type.');
  const amount = pennies(depositGBP || 0);
  if (amount < 0 || !Number.isFinite(amount)) throw new Error('Enter an amount.');
  if (product.termDays && amount <= 0) throw new Error('A fixed saver needs a deposit when you open it.');
  if (amount > pennies(game.cashGBP)) throw new Error('Not enough cash.');
  const acc: BankAccount = {
    id: newId(now),
    bankId,
    product: productId,
    balanceGBP: amount,
    annualRate: product.rate,
    openedAt: now,
    lastAccruedAt: now,
    maturesAt: product.termDays ? now + product.termDays * DAY : undefined,
    interestEarnedGBP: 0,
  };
  game.cashGBP = pennies(game.cashGBP - amount);
  game.accounts.push(acc);
  if (amount > 0) log(game, now, 'deposit', `Opened ${product.name} at ${bank.name}`, -amount);
  return acc;
}

function find(game: GameState, accountId: string) {
  const acc = game.accounts.find((a) => a.id === accountId);
  if (!acc) throw new Error('That account no longer exists.');
  return acc;
}

const label = (game: GameState, acc: BankAccount) =>
  `${productById.get(acc.product)?.name ?? 'Account'} at ${game.banks.find((b) => b.id === acc.bankId)?.name ?? 'bank'}`;

export function isLocked(acc: BankAccount, now = Date.now()) {
  return acc.maturesAt !== undefined && now < acc.maturesAt;
}

/** Move trading cash into an account. Fixed savers can't be topped up. */
export function deposit(game: GameState, accountId: string, amountGBP: number, now = Date.now()) {
  const acc = find(game, accountId);
  if (acc.maturesAt !== undefined) throw new Error("Fixed savers can't be topped up. Open a new one.");
  const amount = pennies(amountGBP);
  if (!(amount > 0)) throw new Error('Enter an amount.');
  if (amount > pennies(game.cashGBP)) throw new Error('Not enough cash.');
  accrue(acc, now);
  acc.balanceGBP += amount;
  game.cashGBP = pennies(game.cashGBP - amount);
  log(game, now, 'deposit', `Paid into ${label(game, acc)}`, -amount);
}

/** What withdrawing `amount` would cost in lost interest right now. */
export function earlyPenalty(acc: BankAccount, now = Date.now()) {
  return isLocked(acc, now) ? acc.interestEarnedGBP : 0;
}

/**
 * Move money from an account back to trading cash. Taking money out of a fixed saver
 * before it matures closes it and forfeits the interest earned.
 * Returns the GBP received.
 */
export function withdraw(game: GameState, accountId: string, amountGBP: number | 'all', now = Date.now()) {
  const acc = find(game, accountId);
  accrue(acc, now);
  if (acc.maturesAt !== undefined) {
    // Fixed savers pay out in full and close.
    const penalty = earlyPenalty(acc, now);
    const out = pennies(Math.max(0, acc.balanceGBP - penalty));
    game.accounts.splice(game.accounts.indexOf(acc), 1);
    game.cashGBP = pennies(game.cashGBP + out);
    log(game, now, 'withdraw', `Closed ${label(game, acc)}${penalty > 0 ? ` early (lost £${penalty.toFixed(2)} interest)` : ''}`, out);
    return out;
  }
  const available = Math.floor(acc.balanceGBP * 100 + 1e-6) / 100; // epsilon guards float error
  const amount = amountGBP === 'all' ? available : pennies(amountGBP);
  if (!(amount > 0)) throw new Error('Enter an amount.');
  if (amount > available) throw new Error('Not enough in this account.');
  acc.balanceGBP -= amount;
  if (acc.balanceGBP < 1e-9) acc.balanceGBP = 0;
  game.cashGBP = pennies(game.cashGBP + amount);
  log(game, now, 'withdraw', `Took money out of ${label(game, acc)}`, amount);
  return amount;
}

/** Close an empty-able account, paying out what's left. */
export function closeAccount(game: GameState, accountId: string, now = Date.now()) {
  const acc = find(game, accountId);
  if (acc.maturesAt !== undefined) return withdraw(game, accountId, 'all', now);
  const out = acc.balanceGBP >= 0.01 ? withdraw(game, accountId, 'all', now) : 0;
  game.cashGBP = pennies(game.cashGBP + acc.balanceGBP); // sub-penny dust
  game.accounts.splice(game.accounts.indexOf(acc), 1);
  return out;
}

/** Close a bank. Only allowed once its accounts are closed. */
export function closeBank(game: GameState, bankId: string) {
  if (game.accounts.some((a) => a.bankId === bankId)) throw new Error('Close its accounts first.');
  game.banks = game.banks.filter((b) => b.id !== bankId);
}

function log(game: GameState, at: number, kind: 'deposit' | 'withdraw', text: string, amountGBP: number) {
  game.history.push({ at, kind, text, amountGBP });
}
