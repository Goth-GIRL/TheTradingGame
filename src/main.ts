import './style.css';
import { CATEGORIES, INSTRUMENTS, bySymbol } from './markets/instruments';
import { PriceFeed, type FeedStatus } from './markets/feed';
import { HistoryStore } from './markets/history';
import { CHART_INTERVALS, GameMarket, type ChartInterval } from './markets/market';
import { testKey } from './markets/twelvedata';
import type { Category } from './markets/types';
import { accrueAll, available, closeAccount, closeBank, gameDate, openAccount, potName, PRODUCTS, productById, setUpBank, transfer, type Pot } from './bank/engine';
import { clockNow, endDay, gameDay, gameTime, msToNextDay } from './clock';
import type { ProductId } from './state/game';
import { exportSave, loadGame, parseSave, resetGame, saveGame } from './state/save';
import { buy, positionValueGBP, sell, summarize, unitPriceGBP } from './trade/engine';
import { drawCandles } from './ui/chart';

let game = loadGame();
let feed!: PriceFeed;
let history!: HistoryStore;
let market!: GameMarket;
let tab: 'trade' | 'bank' | 'settings' = 'trade';
let category: Category = 'stocks';
let selected = INSTRUMENTS[0].symbol;
let interval: ChartInterval = '1day';
let orderMsg = '';
let bankMsg = '';
let selectedAccount = '';
let payFrom: Pot = 'wallet';
let resetArmed = false;

function makeFeed() {
  feed = new PriceFeed({
    instruments: INSTRUMENTS,
    getApiKey: () => game.settings.apiKey,
    savedQuotes: game.quotes,
    savedBudget: game.budget,
  });
  history = new HistoryStore(feed.budget, () => game.settings.apiKey);
  market = new GameMarket({
    createdAt: game.createdAt,
    clock: clockNow(game),
    instruments: INSTRUMENTS,
    startPrices: new Map([...feed.quotes].map(([k, q]) => [k, q.price])),
    saved: game.market,
  });
  game.market = market.snapshot();
  market.syncAnchors(feed.quotes);
  market.advance(clockNow(game)); // prices move for the time you were away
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
      return 'No API key: markets are simulated. Add a free key in Settings so game prices follow real ones.';
    case 'ok':
      return 'Game prices follow real prices from Twelve Data.';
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
      <span class="clock" id="clock" title="10 real minutes = 1 game day. Interest runs on game time."></span>
      <button class="small end-day" id="end-day" title="Skip to the start of the next game day. Interest for the day is paid.">End day ⏭</button>
    </nav>
    <section class="stats" id="stats"></section>
    <p class="status" id="status"></p>
    <main id="view"></main>`;
  $('#end-day')!.addEventListener('click', () => {
    endDay(game);
    market.advance(clockNow(game));
    accrueAll(game);
    persist();
    renderClock();
    renderStats();
    if (tab === 'bank') renderView();
    else renderLive();
  });
  app.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      tab = b.dataset.tab as typeof tab;
      render();
    }),
  );
  renderStats();
  renderStatus();
  renderClock();
  renderView();
}

function renderStats() {
  const s = summarize(game, market.quotes);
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
          <div class="row">${CHART_INTERVALS.map(
            (x) => `<button data-int="${x.id}" class="small ${x.id === interval ? 'active' : ''}">${x.label}</button>`,
          ).join('')}<span class="src" id="chart-src"></span></div>
        </div>
        <canvas id="chart"></canvas>
      </section>
      <section class="order">
        <h3>Invest in ${esc(inst.symbol)}</h3>
        <p class="big" id="order-price"></p>
        <label>Pay from<select id="pay-from"></select></label>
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
      interval = b.dataset.int as ChartInterval;
      renderView();
    }),
  );
  const amount = $<HTMLInputElement>('#amount')!;
  amount.addEventListener('input', renderOrderPreview);
  const paySel = $<HTMLSelectElement>('#pay-from')!;
  if (payFrom !== 'wallet' && !game.accounts.some((a) => a.id === payFrom)) payFrom = 'wallet';
  paySel.innerHTML = potOptions(payFrom);
  paySel.addEventListener('change', () => {
    payFrom = paySel.value;
    renderOrderPreview();
  });
  view.querySelectorAll<HTMLButtonElement>('[data-pct]').forEach((b) =>
    b.addEventListener('click', () => {
      const pct = Number(b.dataset.pct);
      amount.value = (Math.floor(available(game, payFrom) * pct) / 100).toFixed(2);
      renderOrderPreview();
    }),
  );
  $('#buy')!.addEventListener('click', () => {
    try {
      buy(game, selected, Number(amount.value), market.quotes, clockNow(game), payFrom);
      orderMsg = `Invested ${gbp.format(Number(amount.value))} in ${selected} from ${potName(game, payFrom)}.`;
      paySel.innerHTML = potOptions(payFrom);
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
  // Real daily history sets this market's volatility and the chart's history before Day 1.
  void history.refresh(inst, '1day').then((got) => {
    const real = history.real(inst.symbol);
    if (got && real) {
      market.useRealHistory(inst.symbol, real);
      persist();
      renderChart();
    }
  });
}

function renderPrices() {
  const list = $<HTMLUListElement>('#prices');
  if (!list) return;
  list.innerHTML = INSTRUMENTS.filter((i) => i.category === category)
    .map((i) => {
      const q = market.quotes.get(i.symbol)!;
      const realQ = feed.get(i.symbol)!;
      const tip =
        feed.unavailable.get(i.symbol) ??
        (q.source === 'live'
          ? `Game price, following the real price ${fmtPrice(market.get(i.symbol).anchor)} (updated ${new Date(realQ.updatedAt).toLocaleTimeString('en-GB')})`
          : 'Simulated: no real price yet');
      return `<li data-sym="${esc(i.symbol)}" class="${i.symbol === selected ? 'selected' : ''}">
        <span class="sym">${esc(i.symbol)}<small>${esc(i.name)}</small></span>
        <span class="price">${fmtPrice(q.price)} <small>${i.quoteCurrency}</small></span>
        <span class="src src-${q.source}" title="${esc(tip)}">${q.source === 'live' ? 'REAL' : 'SIM'}</span>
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
  const s = market.get(selected);
  drawCandles(canvas, market.candles(selected, interval), fmtPrice);
  const src = $('#chart-src')!;
  src.className = `src src-${s.real ? 'live' : 'simulated'}`;
  src.textContent = s.real ? 'REAL' : 'SIM';
  src.title = [
    'Each candle is one game day (10 real minutes).',
    s.real ? `Prices follow the real price, ${fmtPrice(s.anchor)}.` : 'No real price yet, so this market is simulated.',
    s.realHistory ? 'History before Day 1 is real.' : '',
    `Daily volatility ${(s.vol * 100).toFixed(1)}%${s.volFromReal ? ', measured from real data' : ''}.`,
  ].join(' ');
}

function renderOrderPreview() {
  const el = $('#order-preview');
  const amount = $<HTMLInputElement>('#amount');
  if (!el || !amount) return;
  const unit = unitPriceGBP(selected, market.quotes);
  const amt = Number(amount.value);
  el.textContent =
    unit && amt > 0
      ? `≈ ${(amt / unit).toLocaleString('en-GB', { maximumSignificantDigits: 6 })} units at ${gbp.format(unit)} each`
      : `Available: ${gbp.format(available(game, payFrom))}`;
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
        const worth = positionValueGBP(p, market.quotes);
        const pnl = worth - p.costGBP;
        const pct = (pnl / p.costGBP) * 100;
        return `<tr>
          <td><b>${esc(p.symbol)}</b><br /><small class="muted">${esc(potName(game, p.fundedFrom ?? 'wallet'))}</small></td>
          <td>${fmtPrice(p.entryPrice)}</td>
          <td>${fmtPrice(market.quotes.get(p.symbol)?.price ?? p.entryPrice)}</td>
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
        const got = sell(game, b.dataset.sell!, market.quotes);
        orderMsg = `Sold for ${gbp.format(got)}. The money went back where it came from.`;
        persist();
      } catch (e) {
        orderMsg = e instanceof Error ? e.message : String(e);
      }
      const m = $('#order-msg');
      if (m) m.textContent = orderMsg;
      const ps = $<HTMLSelectElement>('#pay-from');
      if (ps) ps.innerHTML = potOptions(payFrom);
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
  const q = market.quotes.get(selected)!;
  const inst = bySymbol.get(selected)!;
  const op = $('#order-price');
  if (op) op.textContent = `${fmtPrice(q.price)} ${inst.quoteCurrency}`;
}

// ---------- Bank tab ----------

const fine = (n: number) => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;
const pct = (r: number) => `${(r * 100).toFixed(2)}%`;
const dateStr = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function potOptions(selectedPot: Pot, exclude?: Pot) {
  const pots: Pot[] = ['wallet', ...game.accounts.map((a) => a.id)].filter((p) => p !== exclude);
  return pots
    .map((p) => `<option value="${esc(p)}" ${p === selectedPot ? 'selected' : ''}>${esc(potName(game, p))}: ${gbp.format(available(game, p))}</option>`)
    .join('');
}

function renderBank(view: HTMLElement) {
  if (!game.accounts.some((a) => a.id === selectedAccount)) selectedAccount = game.accounts[0]?.id ?? '';
  const acc = game.accounts.find((a) => a.id === selectedAccount);
  const accBank = acc && game.banks.find((b) => b.id === acc.bankId);
  view.innerHTML = `
    <div class="bank-layout">
      <aside class="bank-list">
        ${game.banks.length === 0 ? `<div class="card"><p class="muted">No banks yet. Set one up below, open an account, and move your trading cash in to earn interest. Interest is paid every game day (10 real minutes), even while the game is closed.</p></div>` : ''}
        ${game.banks
          .map((bank) => {
            const accs = game.accounts.filter((a) => a.bankId === bank.id);
            return `<section class="bank-card">
              <header><div><b>${esc(bank.name)}</b><small>Sort code ${esc(bank.sortCode)}</small></div>
                ${accs.length === 0 ? `<button class="small danger" data-close-bank="${bank.id}">Close bank</button>` : ''}</header>
              ${accs
                .map(
                  (a) => `<button class="acc-tile ${a.id === selectedAccount ? 'active-acc' : ''}" data-acc="${a.id}">
                    <span class="acc-name">${esc(a.nickname)}<small>${productById.get(a.product)!.name} · ${pct(a.annualRate)} AER</small><small>${esc(bank.sortCode)} · ${esc(a.accountNumber)}</small></span>
                    <span class="acc-bal" data-bal="${a.id}">${gbp.format(a.balanceGBP)}</span>
                  </button>`,
                )
                .join('') || `<p class="muted small-pad">No accounts yet.</p>`}
            </section>`;
          })
          .join('')}
        <div class="card">
          <h3>Set up a bank</h3>
          <div class="row"><input id="bank-name" maxlength="40" placeholder="Bank name, e.g. Piggy Bank" /><button id="add-bank">Set up</button></div>
        </div>
        ${
          game.banks.length
            ? `<div class="card">
          <h3>Open an account</h3>
          <div class="form">
            <label>Bank<select id="open-bank">${game.banks.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label>
            <label>Account type<select id="open-prod">${PRODUCTS.map((p) => `<option value="${p.id}">${p.name}, ${pct(p.rate)} AER${p.minOpenGBP ? `, min £${p.minOpenGBP.toLocaleString('en-GB')}` : ''}</option>`).join('')}</select></label>
            <label>Nickname<input id="open-nick" maxlength="30" placeholder="e.g. Rainy day" /></label>
            <label>Opening deposit (£)<input id="open-amt" type="number" min="0" step="0.01" placeholder="0.00" /></label>
            <label>Paid from<select id="open-from">${potOptions('wallet')}</select></label>
            <button id="open-acc">Open account</button>
          </div>
          <ul class="muted prod-notes">${PRODUCTS.map((p) => `<li><b>${p.name}</b>: ${p.blurb}</li>`).join('')}</ul>
        </div>`
            : ''
        }
      </aside>
      <section class="acc-detail">
        ${
          acc && accBank
            ? `<div class="card">
          <div class="acc-head">
            <div><small class="muted">${esc(accBank.name)} · ${productById.get(acc.product)!.name}</small><h2>${esc(acc.nickname)}</h2>
              <small class="muted">Sort code ${esc(accBank.sortCode)} · Account ${esc(acc.accountNumber)} · Opened ${dateStr(gameDate(game, acc.openedAt))}</small></div>
            <div class="acc-big"><small class="muted">Balance</small><b data-bal-fine="${acc.id}">${fine(acc.balanceGBP)}</b>
              <small class="up" data-int="${acc.id}">${fine(acc.interestEarnedGBP)} interest earned</small></div>
          </div>
          <h3>Move money</h3>
          <div class="row move">
            <label>From<select id="mv-from">${potOptions(acc.id)}</select></label>
            <label>To<select id="mv-to">${potOptions('wallet')}</select></label>
            <label>Amount (£)<input id="mv-amt" type="number" min="0.01" step="0.01" placeholder="0.00" /></label>
            <button id="mv-all" class="small">All</button>
            <button id="mv-go">Send</button>
          </div>
          <p class="msg" id="bank-msg">${esc(bankMsg)}</p>
          <h3>Statement</h3>
          <div class="scroll"><table class="statement"><thead><tr><th>Date</th><th>Description</th><th>In</th><th>Out</th><th>Balance</th></tr></thead>
          <tbody>${acc.statement
            .slice()
            .reverse()
            .map(
              (t) => `<tr><td>${dateStr(gameDate(game, t.at))}</td><td>${esc(t.text)}</td>
                <td class="up">${t.amountGBP > 0 ? fine(t.amountGBP) : ''}</td><td class="down">${t.amountGBP < 0 ? fine(-t.amountGBP) : ''}</td><td>${fine(t.balanceGBP)}</td></tr>`,
            )
            .join('')}</tbody></table></div>
          <div class="row close-row"><button class="small danger" id="close-acc">Close account</button><span class="muted">Closing moves everything to your trading cash. No fees.</span></div>
        </div>`
            : `<div class="card"><p class="muted">${game.banks.length ? 'Open an account to see it here.' : 'Set up your first bank to get started.'}</p><p class="msg" id="bank-msg">${esc(bankMsg)}</p></div>`
        }
      </section>
    </div>`;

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
  const val = (sel: string) => view.querySelector<HTMLInputElement | HTMLSelectElement>(sel)?.value ?? '';

  const nameInput = view.querySelector<HTMLInputElement>('#bank-name')!;
  const add = () => act(() => `Set up ${setUpBank(game, nameInput.value).name}.`);
  view.querySelector('#add-bank')!.addEventListener('click', add);
  nameInput.addEventListener('keydown', (e) => e.key === 'Enter' && add());

  view.querySelectorAll<HTMLButtonElement>('[data-close-bank]').forEach((b) =>
    b.addEventListener('click', () => act(() => (closeBank(game, b.dataset.closeBank!), 'Bank closed.'))),
  );
  view.querySelectorAll<HTMLButtonElement>('[data-acc]').forEach((b) =>
    b.addEventListener('click', () => {
      selectedAccount = b.dataset.acc!;
      bankMsg = '';
      renderBank(view);
    }),
  );
  view.querySelector('#open-acc')?.addEventListener('click', () =>
    act(() => {
      const a = openAccount(game, val('#open-bank'), val('#open-prod') as ProductId, {
        nickname: val('#open-nick'),
        depositGBP: Number(val('#open-amt')) || 0,
        from: val('#open-from'),
      });
      selectedAccount = a.id;
      return `Opened ${a.nickname}. Account number ${a.accountNumber}.`;
    }),
  );
  view.querySelector('#mv-all')?.addEventListener('click', () => {
    view.querySelector<HTMLInputElement>('#mv-amt')!.value = available(game, val('#mv-from')).toFixed(2);
  });
  view.querySelector('#mv-go')?.addEventListener('click', () =>
    act(() => {
      const amount = Number(val('#mv-amt'));
      transfer(game, val('#mv-from'), val('#mv-to'), amount);
      return `Sent ${gbp.format(amount)} to ${potName(game, val('#mv-to'))}.`;
    }),
  );
  view.querySelector('#close-acc')?.addEventListener('click', () =>
    act(() => `Account closed. ${gbp.format(closeAccount(game, selectedAccount))} moved to your trading cash.`),
  );
}

/** Update ticking balances without redrawing inputs. */
function updateBalances() {
  for (const a of game.accounts) {
    const bal = $(`[data-bal="${a.id}"]`);
    if (bal) bal.textContent = gbp.format(a.balanceGBP);
    const big = $(`[data-bal-fine="${a.id}"]`);
    if (big) big.textContent = fine(a.balanceGBP);
    const int = $(`[data-int="${a.id}"]`);
    if (int) int.textContent = `${fine(a.interestEarnedGBP)} interest earned`;
  }
}

function renderClock() {
  const el = $('#clock');
  if (!el) return;
  const now = clockNow(game);
  const left = Math.ceil(msToNextDay(now, game.createdAt) / 1000);
  el.textContent = `Day ${gameDay(now, game.createdAt)} · ${dateStr(new Date(gameTime(now, game.createdAt)))} · next day in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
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
    if (!resetArmed) {
      resetArmed = true;
      saveMsg.textContent = 'This deletes all your progress. Press Start over again to confirm.';
      return;
    }
    resetArmed = false;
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
  game.market = market.snapshot();
  game.budget = feed.budget.state;
  saveGame(game);
}

let lastStatus = '';
function wireFeed() {
  feed.onChange(() => {
    market.syncAnchors(feed.quotes);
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
  market.advance(clockNow(game));
  renderLive();
}, 3_000);
setInterval(renderClock, 1_000);
setInterval(() => {
  if (document.visibilityState === 'visible') void feed.poll();
}, 10_000);
setInterval(persist, 15_000);
window.addEventListener('resize', renderChart);
window.addEventListener('beforeunload', persist);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && persist());
