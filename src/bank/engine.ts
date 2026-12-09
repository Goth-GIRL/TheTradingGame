import { clockNow, gameDay, gameTime, SPEED } from '../clock';
import type { Bank, BankAccount, GameState, ProductId } from '../state/game';

const YEAR_GAME_MS = 365 * 86_400_000;

export interface Product {
  id: ProductId;
  name: string;
  /** AER, 0.04 = 4%. */
  rate: number;
  /** Lowest balance needed to open the account. */
  minOpenGBP: number;
  blurb: string;
}

/** Accounts every bank offers. Money can come out of any of them at any time, free. */
export const PRODUCTS: Product[] = [
  { id: 'current', name: 'Current account', rate: 0.01, minOpenGBP: 0, blurb: 'Everyday account. Pay for investments straight from it.' },
  { id: 'savings', name: 'Savings account', rate: 0.035, minOpenGBP: 0, blurb: 'Better interest, withdraw any time.' },
  { id: 'premium', name: 'Premium saver', rate: 0.05, minOpenGBP: 1000, blurb: 'Best rate. Needs £1,000 to open.' },
];

export const productById = new Map(PRODUCTS.map((p) => [p.id, p]));

/** Where money sits: trading cash ('wallet') or a bank account id. */
export type Pot = 'wallet' | string;

const pennies = (n: number) => Math.round(n * 100) / 100;
/** Whole pennies available, ignoring float dust. */
const spendable = (n: number) => Math.floor(n * 100 + 1e-6) / 100;

let idCounter = 0;
const newId = (now: number) => `${now.toString(36)}-b${(idCounter++).toString(36)}`;

function digits(n: number, rand: () => number) {
  let s = '';
  for (let k = 0; k < n; k++) s += Math.floor(rand() * 10);
  return s;
}

function pushTxn(acc: BankAccount, at: number, text: string, amountGBP: number) {
  acc.statement.push({ at, text, amountGBP, balanceGBP: acc.balanceGBP });
  if (acc.statement.length > 200) acc.statement.splice(0, acc.statement.length - 200);
}

/**
 * Add interest up to `now`, compounding continuously at the account's AER in game time.
 * Interest shows on the statement once per game day (one line covers any days you were away).
 */
export function accrue(game: GameState, acc: BankAccount, now = clockNow(game)) {
  const dt = now - acc.lastAccruedAt;
  if (dt <= 0) return 0;
  const gained = acc.balanceGBP * ((1 + acc.annualRate) ** ((dt * SPEED) / YEAR_GAME_MS) - 1);
  acc.balanceGBP += gained;
  acc.interestEarnedGBP += gained;
  acc.unpostedInterestGBP += gained;
  acc.lastAccruedAt = now;
  const day = gameDay(now, game.createdAt);
  if (day > acc.lastPostedDay) {
    const days = day - acc.lastPostedDay;
    if (acc.unpostedInterestGBP >= 0.00005) {
      pushTxn(acc, now, days > 1 ? `Interest (${days} days)` : 'Interest', acc.unpostedInterestGBP);
    }
    acc.unpostedInterestGBP = 0;
    acc.lastPostedDay = day;
  }
  return gained;
}

/** Bring every account up to date. Returns total interest added. */
export function accrueAll(game: GameState, now = clockNow(game)) {
  return game.accounts.reduce((sum, a) => sum + accrue(game, a, now), 0);
}

export function bankTotalGBP(game: GameState) {
  return game.accounts.reduce((s, a) => s + a.balanceGBP, 0);
}

export function setUpBank(game: GameState, name: string, now = clockNow(game), rand = Math.random): Bank {
  const clean = name.trim().slice(0, 40);
  if (!clean) throw new Error('Give your bank a name.');
  if (game.banks.some((b) => b.name.toLowerCase() === clean.toLowerCase())) {
    throw new Error('You already have a bank with that name.');
  }
  let sortCode: string;
  do {
    sortCode = `${digits(2, rand)}-${digits(2, rand)}-${digits(2, rand)}`;
  } while (game.banks.some((b) => b.sortCode === sortCode));
  const bank = { id: newId(now), name: clean, sortCode, createdAt: now };
  game.banks.push(bank);
  return bank;
}

/** Open an account, optionally funded from trading cash or another account. */
export function openAccount(
  game: GameState,
  bankId: string,
  productId: ProductId,
  opts: { nickname?: string; depositGBP?: number; from?: Pot } = {},
  now = clockNow(game),
  rand = Math.random,
): BankAccount {
  const bank = game.banks.find((b) => b.id === bankId);
  const product = productById.get(productId);
  if (!bank || !product) throw new Error('Unknown bank or account type.');
  const amount = pennies(opts.depositGBP || 0);
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Enter an amount.');
  if (amount < product.minOpenGBP) throw new Error(`A ${product.name} needs at least £${product.minOpenGBP.toLocaleString('en-GB')} to open.`);
  const from = opts.from ?? 'wallet';
  if (amount > 0 && amount > available(game, from, now)) throw new Error('Not enough money to open with that amount.');
  let accountNumber: string;
  do accountNumber = digits(8, rand);
  while (game.accounts.some((a) => a.accountNumber === accountNumber));
  const acc: BankAccount = {
    id: newId(now),
    bankId,
    product: productId,
    nickname: (opts.nickname ?? '').trim().slice(0, 30) || product.name,
    accountNumber,
    balanceGBP: 0,
    annualRate: product.rate,
    openedAt: now,
    lastAccruedAt: now,
    lastPostedDay: gameDay(now, game.createdAt),
    unpostedInterestGBP: 0,
    interestEarnedGBP: 0,
    statement: [],
  };
  pushTxn(acc, now, 'Account opened', 0);
  game.accounts.push(acc);
  if (amount > 0) transfer(game, from, acc.id, amount, now);
  return acc;
}

export function findAccount(game: GameState, id: string) {
  const acc = game.accounts.find((a) => a.id === id);
  if (!acc) throw new Error('That account no longer exists.');
  return acc;
}

export function potName(game: GameState, pot: Pot) {
  if (pot === 'wallet') return 'Trading cash';
  const acc = game.accounts.find((a) => a.id === pot);
  const bank = acc && game.banks.find((b) => b.id === acc.bankId);
  return acc ? `${bank?.name ?? 'Bank'} ${acc.nickname} (…${acc.accountNumber.slice(-4)})` : 'Closed account';
}

/** Spendable whole pennies in a pot. */
export function available(game: GameState, pot: Pot, now = clockNow(game)) {
  if (pot === 'wallet') return spendable(game.cashGBP);
  const acc = findAccount(game, pot);
  accrue(game, acc, now);
  return spendable(acc.balanceGBP);
}

/** Take money out of a pot, writing a statement line. Throws if there isn't enough. */
export function debit(game: GameState, pot: Pot, amountGBP: number, text: string, now = clockNow(game)) {
  const amount = pennies(amountGBP);
  if (!(amount > 0)) throw new Error('Enter an amount.');
  if (amount > available(game, pot, now)) throw new Error(`Not enough money in ${potName(game, pot)}.`);
  if (pot === 'wallet') {
    game.cashGBP = pennies(game.cashGBP - amount);
    return;
  }
  const acc = findAccount(game, pot);
  acc.balanceGBP -= amount;
  if (acc.balanceGBP < 1e-9) acc.balanceGBP = 0;
  pushTxn(acc, now, text, -amount);
}

/** Put money into a pot, writing a statement line. A closed account falls back to trading cash. */
export function credit(game: GameState, pot: Pot, amountGBP: number, text: string, now = clockNow(game)) {
  const amount = pennies(amountGBP);
  const acc = pot === 'wallet' ? undefined : game.accounts.find((a) => a.id === pot);
  if (!acc) {
    game.cashGBP = pennies(game.cashGBP + amount);
    return 'wallet' as Pot;
  }
  accrue(game, acc, now);
  acc.balanceGBP += amount;
  pushTxn(acc, now, text, amount);
  return pot;
}

/** Move money between trading cash and accounts. No fees, no penalties. */
export function transfer(game: GameState, from: Pot, to: Pot, amountGBP: number, now = clockNow(game)) {
  if (from === to) throw new Error('Pick two different accounts.');
  if (to !== 'wallet') findAccount(game, to);
  const amount = pennies(amountGBP);
  debit(game, from, amount, `Transfer to ${potName(game, to)}`, now);
  credit(game, to, amount, `Transfer from ${potName(game, from)}`, now);
  game.history.push({ at: now, kind: 'transfer', text: `${potName(game, from)} → ${potName(game, to)}`, amountGBP: amount });
}

/** Close an account, moving what's left (including sub-penny interest) to `to`. */
export function closeAccount(game: GameState, accountId: string, to: Pot = 'wallet', now = clockNow(game)) {
  const acc = findAccount(game, accountId);
  if (to === accountId) to = 'wallet';
  accrue(game, acc, now);
  const left = acc.balanceGBP;
  game.accounts.splice(game.accounts.indexOf(acc), 1);
  // Investments paid from this account now pay back to trading cash.
  for (const p of game.positions) if (p.fundedFrom === accountId) p.fundedFrom = undefined;
  const label = `Closed ${acc.nickname} (…${acc.accountNumber.slice(-4)})`;
  if (to === 'wallet') game.cashGBP = pennies(game.cashGBP + left);
  else credit(game, to, left, label, now);
  return pennies(left);
}

/** Close a bank. Only allowed once its accounts are closed. */
export function closeBank(game: GameState, bankId: string) {
  if (game.accounts.some((a) => a.bankId === bankId)) throw new Error('Close its accounts first.');
  game.banks = game.banks.filter((b) => b.id !== bankId);
}

/** Game-time date for a statement line or account. */
export function gameDate(game: GameState, realMs: number) {
  return new Date(gameTime(realMs, game.createdAt));
}
