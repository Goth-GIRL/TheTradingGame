import { newGame, SAVE_VERSION, type GameState } from './game';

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
    positions: arr(data.positions),
    banks: arr<Record<string, unknown>>(data.banks).filter((b) => isObj(b) && typeof b.id === 'string') as unknown as GameState['banks'],
    // Older saves had placeholder accounts without a bank; drop those.
    accounts: arr<Record<string, unknown>>(data.accounts).filter(
      (a) => isObj(a) && typeof a.bankId === 'string' && typeof a.balanceGBP === 'number',
    ) as unknown as GameState['accounts'],
    history: arr(data.history),
    settings: { apiKey: typeof settings.apiKey === 'string' ? settings.apiKey : '' },
    quotes: arr<GameState['quotes'][number]>(data.quotes).filter(
      (q) => isObj(q) && typeof q.symbol === 'string' && typeof q.price === 'number' && q.price > 0,
    ),
    budget: isObj(data.budget) ? (data.budget as unknown as GameState['budget']) : undefined,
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
