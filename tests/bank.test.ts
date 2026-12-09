import { describe, expect, it } from 'vitest';
import { accrueAll, closeAccount, closeBank, deposit, openAccount, setUpBank, withdraw } from '../src/bank/engine';
import { newGame } from '../src/state/game';
import { parseSave } from '../src/state/save';
import { summarize } from '../src/trade/engine';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);

function setup() {
  const g = newGame(T0);
  const bank = setUpBank(g, 'Piggy', T0);
  return { g, bank };
}

describe('banks', () => {
  it('sets up banks with unique names', () => {
    const { g } = setup();
    expect(() => setUpBank(g, ' piggy ')).toThrow('already');
    expect(() => setUpBank(g, '  ')).toThrow('name');
  });

  it('moves money in and out of an easy-access saver and earns interest', () => {
    const { g, bank } = setup();
    const acc = openAccount(g, bank.id, 'easy', 60, T0);
    expect(g.cashGBP).toBe(40);
    deposit(g, acc.id, 40, T0);
    expect(g.cashGBP).toBe(0);
    accrueAll(g, T0 + 365 * DAY);
    expect(acc.balanceGBP).toBeCloseTo(103.5, 6); // 3.5% AER on £100 for a year
    expect(withdraw(g, acc.id, 50, T0 + 365 * DAY)).toBe(50);
    expect(g.cashGBP).toBe(50);
    expect(() => withdraw(g, acc.id, 60, T0 + 365 * DAY)).toThrow('Not enough');
    expect(closeAccount(g, acc.id, T0 + 365 * DAY)).toBeCloseTo(53.5, 2);
    expect(g.cashGBP).toBeCloseTo(103.5, 2);
    expect(g.accounts).toHaveLength(0);
    closeBank(g, bank.id);
    expect(g.banks).toHaveLength(0);
  });

  it('counts interest earned while the game was closed', () => {
    const { g, bank } = setup();
    openAccount(g, bank.id, 'easy', 100, T0);
    const gained = accrueAll(g, T0 + 30 * DAY);
    expect(gained).toBeGreaterThan(0.28);
    expect(gained).toBeLessThan(0.29);
  });

  it('fixed savers lose interest if withdrawn early, keep it after maturity', () => {
    const { g, bank } = setup();
    const a = openAccount(g, bank.id, 'fixed30', 50, T0);
    const b = openAccount(g, bank.id, 'fixed30', 50, T0);
    expect(() => deposit(g, a.id, 1, T0)).toThrow("can't be topped up");
    expect(withdraw(g, a.id, 'all', T0 + 10 * DAY)).toBe(50);
    expect(withdraw(g, b.id, 'all', T0 + 30 * DAY)).toBe(50.18);
    expect(g.accounts).toHaveLength(0);
  });

  it('requires a deposit for fixed savers and enough cash', () => {
    const { g, bank } = setup();
    expect(() => openAccount(g, bank.id, 'fixed365', 0)).toThrow('needs a deposit');
    expect(() => openAccount(g, bank.id, 'easy', 101)).toThrow('Not enough cash');
    expect(() => closeBank(g, (openAccount(g, bank.id, 'current', 0), bank.id))).toThrow('Close its accounts');
  });

  it('includes bank money in net worth and survives a save round trip', () => {
    const { g, bank } = setup();
    openAccount(g, bank.id, 'current', 30, T0);
    const s = summarize(g, new Map());
    expect(s).toMatchObject({ cashGBP: 70, bankGBP: 30, netWorthGBP: 100 });
    const back = parseSave(JSON.stringify(g));
    expect(back.banks).toHaveLength(1);
    expect(back.accounts[0].balanceGBP).toBe(30);
  });
});
