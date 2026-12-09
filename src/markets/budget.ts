/**
 * Tracks Twelve Data credit use so we stay inside the free plan:
 * 8 credits per minute and 800 per day (the day resets at 00:00 UTC).
 */
export interface BudgetState {
  day: string; // YYYY-MM-DD (UTC)
  usedToday: number;
  minuteStart: number; // ms
  usedThisMinute: number;
}

export class CreditBudget {
  state: BudgetState;
  readonly perMinute: number;
  readonly perDay: number;

  constructor(perMinute = 8, perDay = 800, saved?: BudgetState) {
    this.perMinute = perMinute;
    this.perDay = perDay;
    this.state = saved ?? { day: '', usedToday: 0, minuteStart: 0, usedThisMinute: 0 };
  }

  private roll(now: number) {
    const day = new Date(now).toISOString().slice(0, 10);
    if (day !== this.state.day) this.state = { ...this.state, day, usedToday: 0 };
    if (now - this.state.minuteStart >= 60_000) {
      this.state = { ...this.state, minuteStart: now, usedThisMinute: 0 };
    }
  }

  /** Credits that may be spent right now. */
  available(now = Date.now()): number {
    this.roll(now);
    return Math.max(
      0,
      Math.min(this.perMinute - this.state.usedThisMinute, this.perDay - this.state.usedToday),
    );
  }

  spend(n: number, now = Date.now()) {
    this.roll(now);
    this.state.usedThisMinute += n;
    this.state.usedToday += n;
  }

  /** Use up the rest of this minute (the API told us we are over the limit). */
  exhaustMinute(now = Date.now()) {
    this.roll(now);
    this.state.usedThisMinute = this.perMinute;
  }

  exhaustDay(now = Date.now()) {
    this.roll(now);
    this.state.usedToday = this.perDay;
  }

  get usedToday() {
    return this.state.usedToday;
  }
}
