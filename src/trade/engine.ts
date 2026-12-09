import { clockNow } from '../clock';
import { bankTotalGBP, credit, debit, type Pot } from '../bank/engine';
import { convert } from '../markets/currency';
import { bySymbol } from '../markets/instruments';
import type { Quote } from '../markets/types';
import type { GameState, Position } from '../state/game';

type Quotes = Map<string, Quote>;

/** Price of one unit in GBP right now. */
export function unitPriceGBP(symbol: string, quotes: Quotes): number | undefined {
  const inst = bySymbol.get(symbol);
  const q = quotes.get(symbol);
  if (!inst || !q) return undefined;
  return convert(q.price, inst.quoteCurrency, 'GBP', quotes);
}

export function positionValueGBP(p: Position, quotes: Quotes): number {
  const unit = unitPriceGBP(p.symbol, quotes);
  return unit === undefined ? p.costGBP : unit * p.units;
}

export interface Summary {
  cashGBP: number;
  investedGBP: number; // current value of open positions
  equityGBP: number; // cash + invested
  bankGBP: number;
  netWorthGBP: number; // equity + bank
  openPnlGBP: number;
  closedPnlGBP: number;
}

export function summarize(game: GameState, quotes: Quotes): Summary {
  let invested = 0;
  let cost = 0;
  for (const p of game.positions) {
    invested += positionValueGBP(p, quotes);
    cost += p.costGBP;
  }
  const bank = bankTotalGBP(game);
  return {
    cashGBP: game.cashGBP,
    investedGBP: invested,
    equityGBP: game.cashGBP + invested,
    bankGBP: bank,
    netWorthGBP: game.cashGBP + invested + bank,
    openPnlGBP: invested - cost,
    closedPnlGBP: game.closedPnlGBP,
  };
}

export const MIN_TRADE_GBP = 0.01;

/** Round money to pennies to avoid float drift. */
const pennies = (n: number) => Math.round(n * 100) / 100;

let idCounter = 0;
const newId = (now: number) => `${now.toString(36)}-${(idCounter++).toString(36)}`;

/**
 * Spend `amountGBP` on `symbol`, paid from trading cash or a bank account.
 * Throws with a player-facing message if it can't.
 */
export function buy(
  game: GameState,
  symbol: string,
  amountGBP: number,
  quotes: Quotes,
  now = clockNow(game),
  from: Pot = 'wallet',
): Position {
  const amount = pennies(amountGBP);
  if (!Number.isFinite(amount) || amount < MIN_TRADE_GBP) throw new Error('Enter an amount to invest.');
  const unit = unitPriceGBP(symbol, quotes);
  const q = quotes.get(symbol);
  if (unit === undefined || !q) throw new Error('No price for this market yet.');
  debit(game, from, amount, `Bought ${symbol}`, now);
  const pos: Position = {
    id: newId(now),
    symbol,
    units: amount / unit,
    entryPrice: q.price,
    costGBP: amount,
    openedAt: now,
    fundedFrom: from === 'wallet' ? undefined : from,
  };
  game.positions.push(pos);
  game.history.push({ at: now, kind: 'open', text: `Bought ${symbol} at ${q.price}`, amountGBP: -amount });
  return pos;
}

/** Close a position at the current price. The money goes back where it came from. Returns the GBP received. */
export function sell(game: GameState, positionId: string, quotes: Quotes, now = clockNow(game)): number {
  const idx = game.positions.findIndex((p) => p.id === positionId);
  if (idx < 0) throw new Error('That position is already closed.');
  const p = game.positions[idx];
  const unit = unitPriceGBP(p.symbol, quotes);
  if (unit === undefined) throw new Error('No price for this market yet.');
  const proceeds = pennies(unit * p.units);
  const pnl = pennies(proceeds - p.costGBP);
  game.positions.splice(idx, 1);
  credit(game, p.fundedFrom ?? 'wallet', proceeds, `Sold ${p.symbol}`, now);
  game.closedPnlGBP = pennies(game.closedPnlGBP + pnl);
  const q = quotes.get(p.symbol)!;
  game.history.push({
    at: now,
    kind: 'close',
    text: `Sold ${p.symbol} at ${q.price} (${pnl >= 0 ? '+' : ''}£${pnl.toFixed(2)})`,
    amountGBP: proceeds,
  });
  return proceeds;
}
