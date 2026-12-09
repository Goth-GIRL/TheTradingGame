import { describe, expect, it } from 'vitest';
import { accrueAll, available, closeAccount, closeBank, openAccount, setUpBank, transfer } from '../src/bank/engine';
import { clockNow, endDay, gameDay, REAL_MS_PER_GAME_DAY } from '../src/clock';
import type { Quote } from '../src/markets/types';
import { newGame } from '../src/state/game';
import { parseSave } from '../src/state/save';
import { buy, sell, summarize } from '../src/trade/engine';

const GAME_DAY = REAL_MS_PER_GAME_DAY; // 10 real minutes
const T0 = Date.UTC(2026, 0, 1);

function setup() {
  const g = newGame(T0);
  const bank = setUpBank(g, 'Piggy', T0);
  return { g, bank };
}

describe('game clock', () => {
  it('runs 10 real minutes to a game day', () => {
    expect(gameDay(T0, T0)).toBe(1);
    expect(gameDay(T0 + 9 * 60_000, T0)).toBe(1);
    expect(gameDay(T0 + 10 * 60_000, T0)).toBe(2);
  });
});

describe('end day', () => {
  it('skips to the next game day and pays that day of interest', () => {
    const { g, bank } = setup();
    const sav = openAccount(g, bank.id, 'savings', { depositGBP: 100 }, T0);
    const real = T0 + 2 * 60_000; // 2 real minutes into day 1
    endDay(g, real);
    expect(gameDay(clockNow(g, real), T0)).toBe(2);
    endDay(g, real);
    expect(gameDay(clockNow(g, real), T0)).toBe(3);
    accrueAll(g, clockNow(g, real));
    expect(sav.balanceGBP).toBeCloseTo(100 * 1.035 ** (2 / 365), 8);
    expect(sav.statement.at(-1)!.text).toBe('Interest (2 days)');
    // A real minute later the clock keeps running from the skipped-to time.
    expect(gameDay(clockNow(g, real + 60_000), T0)).toBe(3);
  });
});

describe('banks', () => {
  it('gives banks a sort code and accounts an 8-digit number', () => {
    const { g, bank } = setup();
    expect(bank.sortCode).toMatch(/^\d\d-\d\d-\d\d$/);
    const a = openAccount(g, bank.id, 'current', {}, T0);
    expect(a.accountNumber).toMatch(/^\d{8}$/);
    expect(() => setUpBank(g, ' piggy ')).toThrow('already');
  });

  it('moves money freely with statement lines and no penalties', () => {
    const { g, bank } = setup();
    const cur = openAccount(g, bank.id, 'current', { depositGBP: 60 }, T0);
    const sav = openAccount(g, bank.id, 'savings', { depositGBP: 20, from: cur.id }, T0);
    expect(g.cashGBP).toBe(40);
    expect(cur.balanceGBP).toBe(40);
    transfer(g, sav.id, 'wallet', 20, T0 + 1);
    expect(g.cashGBP).toBe(60);
    expect(sav.balanceGBP).toBeCloseTo(0, 6);
    expect(sav.statement.map((t) => t.amountGBP)).toEqual([0, 20, -20]);
    expect(() => transfer(g, cur.id, 'wallet', 41, T0)).toThrow('Not enough');
  });

  it('pays a year of interest in 365 game days (about 2.5 real days)', () => {
    const { g, bank } = setup();
    const sav = openAccount(g, bank.id, 'savings', { depositGBP: 100 }, T0);
    accrueAll(g, T0 + 365 * GAME_DAY);
    expect(sav.balanceGBP).toBeCloseTo(103.5, 6);
    expect(sav.statement.at(-1)!.text).toBe('Interest (365 days)');
  });

  it('writes interest to the statement once per game day', () => {
    const { g, bank } = setup();
    const sav = openAccount(g, bank.id, 'savings', { depositGBP: 100 }, T0);
    for (let t = 0; t <= 3 * GAME_DAY; t += 3000) accrueAll(g, T0 + t);
    expect(sav.statement.filter((t) => t.text === 'Interest')).toHaveLength(3);
  });

  it('enforces the premium minimum and closes accounts at no cost', () => {
    const { g, bank } = setup();
    expect(() => openAccount(g, bank.id, 'premium', { depositGBP: 100 })).toThrow('£1,000');
    const sav = openAccount(g, bank.id, 'savings', { depositGBP: 50 }, T0);
    accrueAll(g, T0 + 30 * GAME_DAY);
    expect(() => closeBank(g, bank.id)).toThrow('Close its accounts');
    expect(closeAccount(g, sav.id, 'wallet', T0 + 30 * GAME_DAY)).toBeCloseTo(50.14, 2);
    expect(g.cashGBP).toBeCloseTo(100.14, 2);
    closeBank(g, bank.id);
    expect(g.banks).toHaveLength(0);
  });

  it('pays for investments from an account and sends the sale back there', () => {
    const { g, bank } = setup();
    const cur = openAccount(g, bank.id, 'current', { depositGBP: 100 }, T0);
    const q = new Map<string, Quote>([
      ['GBP/USD', { symbol: 'GBP/USD', price: 1.25, source: 'live', updatedAt: 0 }],
      ['AAPL', { symbol: 'AAPL', price: 100, source: 'live', updatedAt: 0 }],
    ]);
    const pos = buy(g, 'AAPL', 80, q, T0, cur.id);
    expect(available(g, cur.id, T0)).toBe(20);
    expect(g.cashGBP).toBe(0);
    q.get('AAPL')!.price = 110;
    expect(sell(g, pos.id, q, T0)).toBe(88);
    expect(cur.balanceGBP).toBeCloseTo(108);
    expect(cur.statement.map((t) => t.text)).toContain('Sold AAPL');
    expect(summarize(g, q).netWorthGBP).toBeCloseTo(108);
  });

  it('sends a sale to trading cash if the paying account was closed', () => {
    const { g, bank } = setup();
    const cur = openAccount(g, bank.id, 'current', { depositGBP: 100 }, T0);
    const q = new Map<string, Quote>([
      ['GBP/USD', { symbol: 'GBP/USD', price: 1.25, source: 'live', updatedAt: 0 }],
      ['AAPL', { symbol: 'AAPL', price: 100, source: 'live', updatedAt: 0 }],
    ]);
    const pos = buy(g, 'AAPL', 50, q, T0, cur.id);
    closeAccount(g, cur.id, 'wallet', T0);
    sell(g, pos.id, q, T0);
    expect(g.cashGBP).toBe(100);
  });

  it('survives a save round trip and upgrades older bank saves', () => {
    const { g, bank } = setup();
    openAccount(g, bank.id, 'current', { depositGBP: 30 }, T0);
    const back = parseSave(JSON.stringify(g));
    expect(back.accounts[0]).toMatchObject({ balanceGBP: 30, accountNumber: g.accounts[0].accountNumber });
    const old = parseSave(
      JSON.stringify({
        version: 1,
        banks: [{ id: 'b', name: 'Old', createdAt: 0 }],
        accounts: [{ id: 'a', bankId: 'b', product: 'fixed30', balanceGBP: 10, annualRate: 0.045, lastAccruedAt: 0, maturesAt: 5 }],
      }),
    );
    expect(old.banks[0].sortCode).toBe('00-00-00');
    expect(old.accounts[0]).toMatchObject({ product: 'savings', balanceGBP: 10, statement: [] });
  });
});
