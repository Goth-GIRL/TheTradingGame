import './style.css';
import { CATEGORIES, INSTRUMENTS, bySymbol } from './markets/instruments';
import { PriceFeed, type FeedStatus } from './markets/feed';
import { HistoryStore, INTERVALS, type Interval } from './markets/history';
import { testKey } from './markets/twelvedata';
import type { Category } from './markets/types';
import { accrueAll, closeAccount, closeBank, deposit, earlyPenalty, isLocked, openAccount, PRODUCTS, productById, setUpBank, withdraw } from './bank/engine';
import type { ProductId } from './state/game';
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
let bankMsg = '';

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
    ['Net worth', gbp.format(s.netWorthGBP), ''],
    ['Cash', gbp.format(s.cashGBP), ''],
    ['Invested', gbp.format(s.investedGBP), ''],
    ['In the bank', gbp.format(s.bankGBP), ''],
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
  else if (tab === 'bank') renderBank(view);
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
  if (tab === 'bank') updateBalances();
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

// ---------- Bank tab ----------

const fine = (n: number) => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;
const pct = (r: number) => `${(r * 100).toFixed(2)}%`;
const dateStr = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function renderBank(view: HTMLElement) {
  const now = Date.now();
  view.innerHTML = `
    <div class="bank-top">
      <div class="card">
        <h2>Set up a bank</h2>
        <div class="row"><input id="bank-name" maxlength="40" placeholder="Bank name, e.g. Piggy Bank" /><button id="add-bank">Set up</button></div>
      </div>
      <div class="card products">
        <h2>Account types</h2>
        <ul>${PRODUCTS.map((p) => `<li><b>${p.name}</b> <span class="up">${pct(p.rate)} AER</span><br /><span class="muted">${p.blurb}</span></li>`).join('')}</ul>
      </div>
    </div>
    <p class="msg" id="bank-msg">${esc(bankMsg)}</p>
    ${game.banks.length === 0 ? `<p class="muted">No banks yet. Set one up, then open accounts and move your trading cash into them to earn interest, even while the game is closed.</p>` : ''}
    ${game.banks
      .map((bank) => {
        const accs = game.accounts.filter((a) => a.bankId === bank.id);
        return `<section class="card bank">
          <div class="bank-head"><h2>${esc(bank.name)}</h2>
            ${accs.length === 0 ? `<button class="small danger" data-close-bank="${bank.id}">Close bank</button>` : ''}</div>
          ${accs.length ? `<table><thead><tr><th>Account</th><th>Rate</th><th>Balance</th><th>Interest earned</th><th>Status</th><th>Amount (£)</th><th></th></tr></thead><tbody>
            ${accs
              .map((a) => {
                const prod = productById.get(a.product)!;
                const fixed = a.maturesAt !== undefined;
                const locked = isLocked(a, now);
                return `<tr>
                  <td><b>${prod.name}</b><br /><small class="muted">Opened ${dateStr(a.openedAt)}</small></td>
                  <td>${pct(a.annualRate)}</td>
                  <td data-bal="${a.id}">${fine(a.balanceGBP)}</td>
                  <td class="up" data-int="${a.id}">${fine(a.interestEarnedGBP)}</td>
                  <td>${fixed ? (locked ? `Locked until ${dateStr(a.maturesAt!)}` : 'Matured') : 'Instant access'}</td>
                  <td>${fixed ? '' : `<input class="amt" data-amt="${a.id}" type="number" min="0.01" step="0.01" placeholder="0.00" />`}</td>
                  <td><div class="row">
                    ${fixed ? '' : `<button class="small" data-dep="${a.id}">Pay in</button><button class="small" data-wd="${a.id}">Take out</button>`}
                    <button class="small ${locked ? 'danger' : ''}" data-close="${a.id}">${fixed ? (locked ? 'Withdraw early' : 'Withdraw all') : 'Close'}</button>
                  </div></td>
                </tr>`;
              })
              .join('')}</tbody></table>` : `<p class="muted">No accounts at this bank yet.</p>`}
          <div class="row open-acc">
            <select data-prod="${bank.id}">${PRODUCTS.map((p) => `<option value="${p.id}">${p.name} (${pct(p.rate)})</option>`).join('')}</select>
            <input class="amt" data-open-amt="${bank.id}" type="number" min="0" step="0.01" placeholder="Deposit £" />
            <button class="small" data-open="${bank.id}">Open account</button>
          </div>
        </section>`;
      })
      .join('')}`;

  const act = (fn: () => string) => {
    try {
      bankMsg = fn();
      persist();
    } catch (e) {
      bankMsg = e instanceof Error ? e.message : String(e);
    }
    renderStats();
    renderBank(view);
  };
  const amt = (sel: string) => Number(view.querySelector<HTMLInputElement>(sel)?.value);

  const nameInput = view.querySelector<HTMLInputElement>('#bank-name')!;
  const add = () => act(() => `Set up ${setUpBank(game, nameInput.value).name}.`);
  view.querySelector('#add-bank')!.addEventListener('click', add);
  nameInput.addEventListener('keydown', (e) => e.key === 'Enter' && add());

  view.querySelectorAll<HTMLButtonElement>('[data-close-bank]').forEach((b) =>
    b.addEventListener('click', () => act(() => (closeBank(game, b.dataset.closeBank!), 'Bank closed.'))),
  );
  view.querySelectorAll<HTMLButtonElement>('[data-open]').forEach((b) =>
    b.addEventListener('click', () => {
      const id = b.dataset.open!;
      const prod = view.querySelector<HTMLSelectElement>(`[data-prod="${id}"]`)!.value as ProductId;
      act(() => {
        openAccount(game, id, prod, amt(`[data-open-amt="${id}"]`) || 0);
        return `Opened ${productById.get(prod)!.name}.`;
      });
    }),
  );
  view.querySelectorAll<HTMLButtonElement>('[data-dep]').forEach((b) =>
    b.addEventListener('click', () => {
      const id = b.dataset.dep!;
      act(() => (deposit(game, id, amt(`[data-amt="${id}"]`)), 'Paid in.'));
    }),
  );
  view.querySelectorAll<HTMLButtonElement>('[data-wd]').forEach((b) =>
    b.addEventListener('click', () => {
      const id = b.dataset.wd!;
      act(() => `Moved ${gbp.format(withdraw(game, id, amt(`[data-amt="${id}"]`)))} to your trading cash.`);
    }),
  );
  view.querySelectorAll<HTMLButtonElement>('[data-close]').forEach((b) =>
    b.addEventListener('click', () => {
      const acc = game.accounts.find((a) => a.id === b.dataset.close)!;
      const penalty = earlyPenalty(acc);
      if (penalty > 0 && !window.confirm(`Withdraw early and lose ${gbp.format(penalty)} of interest?`)) return;
      act(() => `Moved ${gbp.format(closeAccount(game, acc.id))} to your trading cash.`);
    }),
  );
}

/** Update ticking balances without redrawing inputs. */
function updateBalances() {
  for (const a of game.accounts) {
    const bal = $(`[data-bal="${a.id}"]`);
    if (bal) bal.textContent = fine(a.balanceGBP);
    const int = $(`[data-int="${a.id}"]`);
    if (int) int.textContent = fine(a.interestEarnedGBP);
  }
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

accrueAll(game); // interest earned while the game was closed
makeFeed();
wireFeed();
render();
void feed.poll();

// Simulated prices tick every few seconds; live polling spends credits as they free up.
setInterval(() => {
  accrueAll(game);
  feed.simulate();
}, 3_000);
setInterval(() => {
  if (document.visibilityState === 'visible') void feed.poll();
}, 10_000);
setInterval(persist, 15_000);
window.addEventListener('resize', renderChart);
window.addEventListener('beforeunload', persist);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && persist());
