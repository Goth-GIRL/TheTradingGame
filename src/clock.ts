/**
 * Game time runs faster than real time: 10 real minutes = 1 game day.
 * Interest and dates on statements use game time. Market prices stay real-time,
 * because they come from the real markets.
 */
export const REAL_MS_PER_GAME_DAY = 10 * 60_000;
export const GAME_DAY_MS = 86_400_000;
export const SPEED = GAME_DAY_MS / REAL_MS_PER_GAME_DAY; // 144x

/**
 * The game's own "now": real time plus any days skipped with End Day.
 * Banks, statements and the clock all use this; market prices stay on real time.
 */
export function clockNow(game: { clockOffsetMs?: number }, realMs = Date.now()) {
  return realMs + (game.clockOffsetMs ?? 0);
}

/** Jump the game clock to the start of the next game day. Returns the new clock time. */
export function endDay(game: { clockOffsetMs?: number; createdAt: number }, realMs = Date.now()) {
  const now = clockNow(game, realMs);
  game.clockOffsetMs = (game.clockOffsetMs ?? 0) + msToNextDay(now, game.createdAt);
  return clockNow(game, realMs);
}

/** Game time (ms) for a real moment, counting from when the save was created. */
export function gameTime(realMs: number, createdAt: number) {
  return createdAt + (realMs - createdAt) * SPEED;
}

/** Game day number, starting at Day 1. */
export function gameDay(realMs: number, createdAt: number) {
  return Math.floor((realMs - createdAt) / REAL_MS_PER_GAME_DAY) + 1;
}

/** Real ms until the next game day starts. */
export function msToNextDay(realMs: number, createdAt: number) {
  return REAL_MS_PER_GAME_DAY - ((realMs - createdAt) % REAL_MS_PER_GAME_DAY);
}
