const BASE = 'https://api.twelvedata.com';

export class ApiError extends Error {
  readonly code: number;
  constructor(message: string, code: number) {
    super(message);
    this.code = code;
  }
  /** Out of per-minute or daily credits. */
  get isRateLimit() {
    return this.code === 429;
  }
  /** 401 is a wrong key. (403 means a symbol needs a paid plan, which is per symbol.) */
  get isBadKey() {
    return this.code === 401;
  }
}

type PriceBody = { price?: string; code?: number; message?: string; status?: string };

/**
 * Fetch latest prices for several symbols in one request (1 credit per symbol).
 * Returns prices found and per-symbol errors; throws ApiError if the whole request failed.
 */
export async function fetchPrices(
  symbols: string[],
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ prices: Map<string, number>; errors: Map<string, string> }> {
  const url = `${BASE}/price?symbol=${encodeURIComponent(symbols.join(','))}&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetchImpl(url);
  if (!res.ok) throw new ApiError(`HTTP ${res.status}`, res.status);
  const body = (await res.json()) as PriceBody | Record<string, PriceBody>;
  return parsePriceResponse(symbols, body);
}

export function parsePriceResponse(
  symbols: string[],
  body: PriceBody | Record<string, PriceBody>,
) {
  // Whole-request error: bad key or out of credits. Other errors on a single-symbol
  // request (403 paid plan, 404 unknown symbol) are about that symbol only.
  const top = body as PriceBody;
  if (top.status === 'error' && (symbols.length > 1 || top.code === 401 || top.code === 429)) {
    const b = body as PriceBody;
    throw new ApiError(b.message ?? 'Unknown error', b.code ?? 0);
  }
  const prices = new Map<string, number>();
  const errors = new Map<string, string>();
  // A single symbol gets a flat body; several get one entry per symbol.
  const entries: [string, PriceBody][] =
    symbols.length === 1
      ? [[symbols[0], body as PriceBody]]
      : symbols.map((s) => [s, (body as Record<string, PriceBody>)[s] ?? {}]);
  for (const [sym, b] of entries) {
    const p = b.price !== undefined ? Number(b.price) : NaN;
    if (Number.isFinite(p) && p > 0) prices.set(sym, p);
    else errors.set(sym, b.message ?? 'No price returned');
  }
  return { prices, errors };
}

/** Cheap call to check a key works (costs 1 credit). */
export async function testKey(apiKey: string, fetchImpl: typeof fetch = fetch) {
  const { prices } = await fetchPrices(['EUR/USD'], apiKey, fetchImpl);
  return prices.has('EUR/USD');
}
