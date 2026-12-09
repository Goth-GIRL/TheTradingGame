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
