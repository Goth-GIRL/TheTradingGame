/** Standard normal sample (Box-Muller). */
export function gaussian(rand: () => number = Math.random): number {
  let u = 0;
  while (u === 0) u = rand();
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const MS_PER_DAY = 86_400_000;

/**
 * One step of a driftless geometric random walk.
 * `dailyVol` is the standard deviation of a day's return; it scales with sqrt(time).
 */
export function stepPrice(
  price: number,
  dailyVol: number,
  elapsedMs: number,
  rand: () => number = Math.random,
): number {
  if (elapsedMs <= 0) return price;
  const sigma = dailyVol * Math.sqrt(elapsedMs / MS_PER_DAY);
  return price * Math.exp(sigma * gaussian(rand) - (sigma * sigma) / 2);
}
