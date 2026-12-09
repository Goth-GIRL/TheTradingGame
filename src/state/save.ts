import { newGame, SAVE_VERSION, type BankAccount, type GameState } from './game';

export const SAVE_KEY = 'tradingGame.save';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Turn untrusted JSON (localStorage or an imported file) into a valid GameState.
 * Missing or broken fields fall back to new-game defaults rather than failing.
 */
export function parseSave(raw: string): GameState {
  const data: unknown = JSON.parse(raw);
  if (!isObj(data)) throw new Error('Save file is not an object');
  if (typeof data.version !== 'number' || data.version > SAVE_VERSION) {
    throw new Error('Save file is from an unknown or newer version');
  }
  const base = newGame();
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const settings = isObj(data.settings) ? data.settings : {};
  return {
    version: SAVE_VERSION,
    createdAt: num(data.createdAt, base.createdAt),
    lastSavedAt: num(data.lastSavedAt, base.lastSavedAt),
    cashGBP: num(data.cashGBP, base.cashGBP),
    closedPnlGBP: num(data.closedPnlGBP, 0),
    clockOffsetMs: Math.max(0, num(data.clockOffsetMs, 0)),
    positions: arr(data.positions),
    banks: arr<Record<string, unknown>>(data.banks)
      .filter((b) => isObj(b) && typeof b.id === 'string')
      .map((b) => ({
        id: b.id as string,
        name: typeof b.name === 'string' ? b.name : 'Bank',
        sortCode: typeof b.sortCode === 'string' ? b.sortCode : '00-00-00',
        createdAt: num(b.createdAt, base.createdAt),
      })),
    accounts: arr<Record<string, unknown>>(data.accounts)
      .filter((a) => isObj(a) && typeof a.bankId === 'string' && typeof a.balanceGBP === 'number')
      .map((a, k) => normalizeAccount(a, k)),
    history: arr(data.history),
    settings: { apiKey: typeof settings.apiKey === 'string' ? settings.apiKey : '' },
    quotes: arr<GameState['quotes'][number]>(data.quotes).filter(
      (q) => isObj(q) && typeof q.symbol === 'string' && typeof q.price === 'number' && q.price > 0,
    ),
    market:
      isObj(data.market) && typeof data.market.lastClock === 'number' && isObj(data.market.syms)
        ? (data.market as unknown as GameState['market'])
        : undefined,
    budget: isObj(data.budget) ? (data.budget as unknown as GameState['budget']) : undefined,
  };
}

const PRODUCT_IDS = ['current', 'savings', 'premium'];

/** Fill in fields older saves don't have (v0.3 had fixed-term savers and no statements). */
function normalizeAccount(a: Record<string, unknown>, k: number): BankAccount {
  const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const product = (PRODUCT_IDS.includes(a.product as string) ? a.product : a.product === 'current' ? 'current' : 'savings') as BankAccount['product'];
  const now = Date.now();
  return {
    id: String(a.id),
    bankId: String(a.bankId),
    product,
    nickname: typeof a.nickname === 'string' ? a.nickname : product === 'current' ? 'Current account' : 'Savings account',
    accountNumber: typeof a.accountNumber === 'string' ? a.accountNumber : String(10000000 + k).slice(-8),
    balanceGBP: n(a.balanceGBP, 0),
    annualRate: n(a.annualRate, 0.01),
    openedAt: n(a.openedAt, now),
    lastAccruedAt: n(a.lastAccruedAt, now),
    lastPostedDay: n(a.lastPostedDay, 0),
    unpostedInterestGBP: n(a.unpostedInterestGBP, 0),
    interestEarnedGBP: n(a.interestEarnedGBP, 0),
    statement: Array.isArray(a.statement) ? (a.statement as BankAccount['statement']) : [],
  };
}

export function loadGame(store: Store = localStorage): GameState {
  const raw = store.getItem(SAVE_KEY);
  if (!raw) return newGame();
  try {
    return parseSave(raw);
  } catch (e) {
    console.warn('Could not read save, keeping a backup and starting fresh', e);
    store.setItem(`${SAVE_KEY}.broken.${Date.now()}`, raw);
    return newGame();
  }
}

export function saveGame(state: GameState, store: Store = localStorage, now = Date.now()) {
  state.lastSavedAt = now;
  store.setItem(SAVE_KEY, JSON.stringify(state));
}

/** Save file contents for download. The API key is left out so it isn't shared by accident. */
export function exportSave(state: GameState): string {
  return JSON.stringify({ ...state, settings: { ...state.settings, apiKey: '' } }, null, 2);
}

export function resetGame(store: Store = localStorage) {
  store.removeItem(SAVE_KEY);
  return newGame();
}
