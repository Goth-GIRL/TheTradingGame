import { describe, expect, it } from 'vitest';
import { newGame, STARTING_CASH } from '../src/state/game';
import { exportSave, loadGame, parseSave, SAVE_KEY, saveGame } from '../src/state/save';

class MemStore {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

describe('save', () => {
  it('starts a new game with £100', () => {
    expect(loadGame(new MemStore()).cashGBP).toBe(STARTING_CASH);
  });
  it('round-trips through storage', () => {
    const s = new MemStore();
    const g = newGame();
    g.cashGBP = 123.45;
    g.settings.apiKey = 'abc';
    saveGame(g, s);
    expect(loadGame(s)).toMatchObject({ cashGBP: 123.45, settings: { apiKey: 'abc' } });
  });
  it('keeps a backup and starts fresh if the save is corrupt', () => {
    const s = new MemStore();
    s.setItem(SAVE_KEY, '{not json');
    expect(loadGame(s).cashGBP).toBe(STARTING_CASH);
    expect([...s.data.keys()].some((k) => k.startsWith(`${SAVE_KEY}.broken.`))).toBe(true);
  });
  it('fills bad fields with defaults and rejects newer versions', () => {
    expect(parseSave('{"version":1,"cashGBP":"lots"}').cashGBP).toBe(STARTING_CASH);
    expect(() => parseSave('{"version":99}')).toThrow();
  });
  it('leaves the API key out of exports', () => {
    const g = newGame();
    g.settings.apiKey = 'secret';
    expect(exportSave(g)).not.toContain('secret');
  });
});
