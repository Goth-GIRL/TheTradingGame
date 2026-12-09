import './style.css';
import { CATEGORIES, INSTRUMENTS, bySymbol } from './markets/instruments';
import { PriceFeed, type FeedStatus } from './markets/feed';
import { HistoryStore, INTERVALS, type Interval } from './markets/history';
import { testKey } from './markets/twelvedata';
import type { Category } from './markets/types';
import { exportSave, loadGame, parseSave, resetGame, saveGame } from './state/save';
import { buy, positionValueGBP, sell, summarize, unitPriceGBP } from './trade/engine';
import { drawCandles } from './ui/chart';

let game = loadGame();
let feed!: PriceFeed;
let history!: HistoryStore;
let tab: 'trade' | 'bank' | 'settings' = 'trade';
let category: Category = 'stocks';
let selected = INSTRUMENTS[0].symbol;
let interval: Interval = '1day';
let orderMsg = '';

function makeFeed() {
  feed = new PriceFeed({
    instruments: INSTRUMENTS,
    getApiKey: () => game.settings.apiKey,
    savedQuotes: game.quotes,
    savedBudget: game.budget,
  });
  history = new HistoryStore(feed.budget, () => game.settings.apiKey);
}

const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const signed = (n: number) => `${n >= 0 ? '+' : '−'}${gbp.format(Math.abs(n))}`;
const fmtPrice = (p: number) =>
  p.toLocaleString('en-GB', { maximumFractionDigits: p < 10 ? 5 : 2, minimumFractionDigits: 2 });
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const pnlClass = (n: number) => (n > 0.004 ? 'up' : n < -0.004 ? 'down' : '');

function statusText(s: FeedStatus): string {
  switch (s.kind) {
    case 'no-key':
      return 'No API key: prices are simulated. Add a free key in Settings for real prices.';
    case 'ok':
      return 'Live prices from Twelve Data.';
    case 'rate-limited':
      return 'Per-minute limit reached. Live prices resume shortly; others are simulated meanwhile.';
    case 'daily-limit':
      return 'Daily limit of free credits used. Prices are simulated until 00:00 UTC.';
    case 'bad-key':
      return `API key rejected (${s.message}). Check it in Settings.`;
    case 'offline':
      return `Could not reach the price service (${s.message}). Prices are simulated.`;
  }
}

const app = document.querySelector<HTMLDivElement>('#app')!;
const $ = <T extends Element = HTMLElement>(sel: string) => app.querySelector<T>(sel);

function render() {
  app.innerHTML = `
    <nav class="tabs">
      ${(['trade', 'bank', 'settings'] as const)
        .map((t) => `<button data-tab="${t}" class="${t === tab ? 'active' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`)
        .join('')}
    </nav>
    <section class="stats" id="stats"></section>
    <p class="status" id="status"></p>
    <main id="view"></main>`;
  app.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      tab = b.dataset.tab as typeof tab;
      render();
    }),
  );
  renderStats();
  renderStatus();
  renderView();
}

function renderStats() {
  const s = summarize(game, feed.quotes);
  const el = $('#stats');
  if (!el) return;
  el.innerHTML = [
    ['Equity', gbp.format(s.equityGBP), ''],
    ['Cash', gbp.format(s.cashGBP), ''],
    ['Invested', gbp.format(s.investedGBP), ''],
    ['Open P&L', signed(s.openPnlGBP), pnlClass(s.openPnlGBP)],
    ['Closed P&L', signed(s.closedPnlGBP), pnlClass(s.closedPnlGBP)],
  ]
    .map(([k, v, c]) => `<div><span>${k}</span><b class="${c}">${v}</b></div>`)
    .join('');
}

function renderStatus() {
  const el = $('#status');
  if (!el) return;
  el.className = `status status-${feed.status.kind}`;
  el.textContent = statusText(feed.status);
}

function renderView() {
  const view = $('#view')!;
  if (tab === 'trade') renderTrade(view);
  else if (tab === 'bank') view.innerHTML = `<p class="hint">Banks and savings accounts arrive in step 3.</p>`;
  else renderSettings(view);
  updatePriority();
}

// ---------- Trade tab ----------

function renderTrade(view: HTMLElement) {
  const inst = bySymbol.get(selected)!;
  view.innerHTML = `
    <div class="trade">
      <aside class="markets">
        <div class="cats">${CATEGORIES.map(
          (c) => `<button data-cat="${c.id}" class="${c.id === category ? 'active' : ''}">${c.label}</button>`,
        ).join('')}</div>
        <ul class="prices" id="prices"></ul>
      </aside>
      <section class="chart-panel">
        <div class="chart-head">
          <div><b>${esc(inst.symbol)}</b> <span class="muted">${esc(inst.name)}</span></div>
          <div class="row">${INTERVALS.map(
            (x) => `<button data-int="${x.id}" class="small ${x.id === interval ? 'active' : ''}">${x.label}</button>`,
          ).join('')}<span class="src" id="chart-src"></span></div>
        </div>
        <canvas id="chart"></canvas>
      </section>
      <section class="order">
        <h3>Invest in ${esc(inst.symbol)}</h3>
        <p class="big" id="order-price"></p>
        <label>Amount (£)<input id="amount" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00" /></label>
        <div class="row quick">
          ${[10, 25, 50, 100].map((p) => `<button class="small" data-pct="${p}">${p === 100 ? 'All' : p + '%'}</button>`).join('')}
        </div>
        <p class="muted" id="order-preview"></p>
        <button id="buy" class="buy">Buy</button>
        <p class="msg" id="order-msg">${esc(orderMsg)}</p>
      </section>
    </div>
    <section class="positions">
      <h3>Your investments</h3>
      <div id="positions"></div>
    </section>`;

  view.querySelectorAll<HTMLButtonElement>('[data-cat]').forEach((b) =>
    b.addEventListener('click', () => {
      category = b.dataset.cat as Category;
      selected = INSTRUMENTS.find((i) => i.category === category)!.symbol;
      orderMsg = '';
      renderView();
    }),
  );
  view.querySelectorAll<HTMLButtonElement>('[data-int]').forEach((b) =>
    b.addEventListener('click', () => {
      interval = b.dataset.int as Interval;
      renderView();
    }),
  );
  const amount = $<HTMLInputElement>('#amount')!;
  amount.addEventListener('input', renderOrderPreview);
  view.querySelectorAll<HTMLButtonElement>('[data-pct]').forEach((b) =>
    b.addEventListener('click', () => {
      const pct = Number(b.dataset.pct);
      amount.value = (Math.floor(game.cashGBP * pct) / 100).toFixed(2);
      renderOrderPreview();
    }),
  );
  $('#buy')!.addEventListener('click', () => {
    try {
      buy(game, selected, Number(amount.value), feed.quotes);
      orderMsg = `Invested ${gbp.format(Number(amount.value))} in ${selected}.`;
      amount.value = '';
      persist();
    } catch (e) {
      orderMsg = e instanceof Error ? e.message : String(e);
    }
    $('#order-msg')!.textContent = orderMsg;
    updatePriority();
    renderLive();
  });

  renderLive();
  void history.refresh(inst, interval).then((got) => got && renderChart());
}

function renderPrices() {
  const list = $<HTMLUListElement>('#prices');
  if (!list) return;
  list.innerHTML = INSTRUMENTS.filter((i) => i.category === category)
    .map((i) => {
      const q = feed.get(i.symbol)!;
      const tip = feed.unavailable.get(i.symbol) ?? `Updated ${new Date(q.updatedAt).toLocaleTimeString('en-GB')}`;
      return `<li data-sym="${esc(i.symbol)}" class="${i.symbol === selected ? 'selected' : ''}">
        <span class="sym">${esc(i.symbol)}<small>${esc(i.name)}</small></span>
        <span class="price">${fmtPrice(q.price)} <small>${i.quoteCurrency}</small></span>
        <span class="src src-${q.source}" title="${esc(tip)}">${q.source === 'live' ? 'LIVE' : 'SIM'}</span>
      </li>`;
    })
    .join('');
  list.querySelectorAll<HTMLLIElement>('li').forEach((li) =>
    li.addEventListener('click', () => {
      selected = li.dataset.sym!;
      orderMsg = '';
      renderView();
    }),
  );
}

function renderChart() {
  const canvas = $<HTMLCanvasElement>('#chart');
  if (!canvas) return;
  const inst = bySymbol.get(selected)!;
  const entry = history.get(inst, interval, feed.get(selected)!.price);
  drawCandles(canvas, entry.candles, fmtPrice);
  const src = $('#chart-src')!;
  src.className = `src src-${entry.source}`;
  src.textContent = entry.source === 'live' ? 'LIVE' : 'SIM';
  src.title = entry.source === 'live' ? 'Real price history' : 'Simulated history (no key or no credits left)';
}

function renderOrderPreview() {
  const el = $('#order-preview');
  const amount = $<HTMLInputElement>('#amount');
  if (!el || !amount) return;
  const unit = unitPriceGBP(selected, feed.quotes);
  const amt = Number(amount.value);
  el.textContent =
    unit && amt > 0
      ? `≈ ${(amt / unit).toLocaleString('en-GB', { maximumSignificantDigits: 6 })} units at ${gbp.format(unit)} each`
      : `Cash available: ${gbp.format(game.cashGBP)}`;
}

function renderPositions() {
  const el = $('#positions');
  if (!el) return;
  if (game.positions.length === 0) {
    el.innerHTML = `<p class="muted">Nothing invested yet. Pick a market and press Buy.</p>`;
    return;
  }
  el.innerHTML = `<table>
    <thead><tr><th>Market</th><th>Bought at</th><th>Now</th><th>Paid</th><th>Worth</th><th>P&L</th><th></th></tr></thead>
    <tbody>${game.positions
      .map((p) => {
        const worth = positionValueGBP(p, feed.quotes);
        const pnl = worth - p.costGBP;
        const pct = (pnl / p.costGBP) * 100;
        return `<tr>
          <td><b>${esc(p.symbol)}</b></td>
          <td>${fmtPrice(p.entryPrice)}</td>
          <td>${fmtPrice(feed.get(p.symbol)?.price ?? p.entryPrice)}</td>
          <td>${gbp.format(p.costGBP)}</td>
          <td>${gbp.format(worth)}</td>
          <td class="${pnlClass(pnl)}">${signed(pnl)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)</td>
          <td><button class="small sell" data-sell="${esc(p.id)}">Sell</button></td>
        </tr>`;
      })
      .join('')}</tbody></table>`;
  el.querySelectorAll<HTMLButtonElement>('[data-sell]').forEach((b) =>
    b.addEventListener('click', () => {
      try {
        const got = sell(game, b.dataset.sell!, feed.quotes);
        orderMsg = `Sold for ${gbp.format(got)}.`;
        persist();
      } catch (e) {
        orderMsg = e instanceof Error ? e.message : String(e);
      }
      const m = $('#order-msg');
      if (m) m.textContent = orderMsg;
      updatePriority();
      renderLive();
    }),
  );
}

/** Redraw everything that moves with prices. */
function renderLive() {
  renderStats();
  if (tab !== 'trade') return;
  renderPrices();
  renderChart();
  renderPositions();
  renderOrderPreview();
  const q = feed.get(selected)!;
  const inst = bySymbol.get(selected)!;
  const op = $('#order-price');
  if (op) op.textContent = `${fmtPrice(q.price)} ${inst.quoteCurrency}`;
}

// ---------- Settings tab ----------

function renderSettings(view: HTMLElement) {
  const b = feed.budget;
  view.innerHTML = `
    <div class="card">
      <h2>Price data</h2>
      <p>Get a free API key at <a href="https://twelvedata.com/pricing" target="_blank" rel="noopener">twelvedata.com</a>.
      The free plan allows ${b.perMinute} prices a minute and ${b.perDay} a day. The key is stored only in this browser.</p>
      <label>API key <input id="key" type="password" autocomplete="off" value="${esc(game.settings.apiKey)}" /></label>
      <div class="row"><button id="save-key">Save key</button><button id="test-key">Test key</button></div>
      <p id="key-msg"></p>
      <p>Credits used today: ${b.usedToday} / ${b.perDay}</p>
    </div>
    <div class="card">
      <h2>Save file</h2>
      <p>The game saves automatically in this browser.</p>
      <div class="row">
        <button id="export">Export save</button>
        <label class="file">Import save<input id="import" type="file" accept="application/json" /></label>
        <button id="reset" class="danger">Start over</button>
      </div>
      <p id="save-msg"></p>
    </div>`;
  const keyInput = $<HTMLInputElement>('#key')!;
  const keyMsg = $('#key-msg')!;
  const saveMsg = $('#save-msg')!;
  $('#save-key')!.addEventListener('click', () => {
    game.settings.apiKey = keyInput.value.trim();
    feed.resetKey();
    persist();
    keyMsg.textContent = 'Saved.';
    void feed.poll().then(renderStatus);
  });
  $('#test-key')!.addEventListener('click', async () => {
    keyMsg.textContent = 'Testing…';
    try {
      keyMsg.textContent = (await testKey(keyInput.value.trim())) ? 'Key works.' : 'No price returned.';
    } catch (e) {
      keyMsg.textContent = `Key test failed: ${e instanceof Error ? e.message : e}`;
    }
  });
  $('#export')!.addEventListener('click', () => {
    persist();
    const url = URL.createObjectURL(new Blob([exportSave(game)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'trading-game-save.json' });
    a.click();
    URL.revokeObjectURL(url);
  });
  $<HTMLInputElement>('#import')!.addEventListener('change', async (ev) => {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const imported = parseSave(await file.text());
      imported.settings.apiKey ||= game.settings.apiKey; // exports leave the key out
      game = imported;
      restart();
    } catch (e) {
      saveMsg.textContent = `Import failed: ${e instanceof Error ? e.message : e}`;
    }
  });
  $('#reset')!.addEventListener('click', () => {
    if (!window.confirm('Start over with £100? This deletes your current progress.')) return;
    const key = game.settings.apiKey;
    game = resetGame();
    game.settings.apiKey = key;
    restart();
  });
}

// ---------- Wiring ----------

function updatePriority() {
  const held = game.positions.map((p) => p.symbol);
  const visible = tab === 'trade' ? INSTRUMENTS.filter((i) => i.category === category).map((i) => i.symbol) : [];
  feed.setPriority([...new Set([selected, ...held, ...visible])]);
}

function persist() {
  game.quotes = feed.snapshot();
  game.budget = feed.budget.state;
  saveGame(game);
}

let lastStatus = '';
function wireFeed() {
  feed.onChange(() => {
    if (feed.status.kind !== lastStatus) {
      lastStatus = feed.status.kind;
      renderStatus();
    }
    renderLive();
  });
}

function restart() {
  makeFeed();
  wireFeed();
  persist();
  render();
  void feed.poll();
}

makeFeed();
wireFeed();
render();
void feed.poll();

// Simulated prices tick every few seconds; live polling spends credits as they free up.
setInterval(() => feed.simulate(), 3_000);
setInterval(() => {
  if (document.visibilityState === 'visible') void feed.poll();
}, 10_000);
setInterval(persist, 15_000);
window.addEventListener('resize', renderChart);
window.addEventListener('beforeunload', persist);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && persist());
