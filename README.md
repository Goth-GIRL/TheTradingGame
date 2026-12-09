# The Trading Game

A single-player idle trading game. You start with £100, trade real markets (stocks, forex,
commodities, indices, crypto) and move your profits into banks and savings accounts.
Everything is saved in your browser.

## Run it

```sh
npm install
npm run dev     # http://localhost:5173
npm test
npm run build
npm run build:release   # release/TheTradingGame.html, one file that opens with a double click
```

## Play in the browser

Once GitHub Pages is switched on (Settings → Pages → Deploy from a branch →
`claude/project-thread-98ay0s`, folder `/docs`), the game is at
https://goth-girl.github.io/TheTradingGame/. `npm run build:release` refreshes `docs/index.html`.

## Game time

10 real minutes = 1 game day, and **End day** skips straight to the next one. Bank interest,
statement dates and market prices all run on game time, so a year of interest takes about
2.5 real days.

Market prices are game prices built from real data (`src/markets/market.ts`):

- the first real price for a market snaps its game price and chart to reality,
- after that the game price wanders on its own (one candle per game day) but is pulled back
  toward the latest real price, with a half-life of 20 game days,
- volatility is measured from the real daily history when it has been fetched,
- real daily candles become the chart's history before Day 1.

Markets with no real price yet (no API key) are fully simulated and marked SIM.

## Download

Grab `TheTradingGame.html` from the latest GitHub release and double-click it. It runs in your
browser straight from disk and saves there too. Keep the file in the same place so your save
stays linked to it (browsers key saved data to the file's location).

## Prices

Real prices come from [Twelve Data](https://twelvedata.com/pricing). Get a free key and paste it
into **Settings**. The key is stored only in your browser.

The free plan allows 8 prices a minute and 800 a day, so the game:

- refreshes held and on-screen symbols about once a minute, and the rest about every 5 minutes,
- pauses polling while the tab is hidden,
- marks each price **LIVE** or **SIM**. Without a key, when a limit is hit, or for symbols the
  free plan doesn't cover, prices continue as a simulated random walk from the last real price.

Indices and oil/gas are traded through the US ETFs that track them (SPY, QQQ, DIA, IWM, USO, UNG),
because the free plan doesn't include index or commodity feeds directly.

## Code layout

- `src/markets/` price catalogue, Twelve Data client, credit budget, simulator, GBP conversion, price feed
- `src/state/` game state and browser save/load/export
- `src/main.ts` UI shell (Trade, Bank, Settings tabs)
