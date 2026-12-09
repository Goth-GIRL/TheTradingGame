import './style.css';
import { CATEGORIES, INSTRUMENTS } from './markets/instruments';
import { PriceFeed, type FeedStatus } from './markets/feed';
import { testKey } from './markets/twelvedata';
import type { Category } from './markets/types';
import { exportSave, loadGame, parseSave, resetGame, saveGame } from './state/save';

let game = loadGame();
let feed = makeFeed();
let tab: 'trade' | 'bank' | 'settings' = 'trade';
let category: Category = 'stocks';
let selected = INSTRUMENTS[0].symbol;

function makeFeed() {
  return new PriceFeed({
    instruments: INSTRUMENTS,
    getApiKey: () => game.settings.apiKey,
    savedQuotes: game.quotes,
    savedBudget: game.budget,
  });
}

const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const fmtPrice = (p: number) =>
  p.toLocaleString('en-GB', { maximumFractionDigits: p < 10 ? 5 : 2, minimumFractionDigits: 2 });
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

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

function render() {
  app.innerHTML = `
    <nav class="tabs">
      ${(['trade', 'bank', 'settings'] as const)
        .map((t) => `<button data-tab="${t}" class="${t === tab ? 'active' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`)
        .join('')}
    </nav>
    <section class="stats">
      <div><span>Cash</span><b>${gbp.format(game.cashGBP)}</b></div>
      <div><span>Open positions</span><b>${game.positions.length}</b></div>
      <div><span>Bank accounts</span><b>${game.accounts.length}</b></div>
    </section>
    <p class="status status-${feed.status.kind}" id="status">${esc(statusText(feed.status))}</p>
    <main id="view"></main>`;
  app.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      tab = b.dataset.tab as typeof tab;
      render();
    }),
  );
  renderView();
}

function renderView() {
  const view = app.querySelector<HTMLElement>('#view')!;
  if (tab === 'trade') {
    view.innerHTML = `
      <div class="cats">${CATEGORIES.map(
        (c) => `<button data-cat="${c.id}" class="${c.id === category ? 'active' : ''}">${c.label}</button>`,
      ).join('')}</div>
      <ul class="prices" id="prices"></ul>
      <p class="hint">Charts and buy/sell arrive in the next step.</p>`;
    view.querySelectorAll<HTMLButtonElement>('[data-cat]').forEach((b) =>
      b.addEventListener('click', () => {
        category = b.dataset.cat as Category;
        renderView();
        updatePriority();
      }),
    );
    renderPrices();
  } else if (tab === 'bank') {
    view.innerHTML = `<p class="hint">Banks and savings accounts arrive in step 3.</p>`;
  } else {
    renderSettings(view);
  }
}

function renderPrices() {
  const list = app.querySelector<HTMLUListElement>('#prices');
  if (!list) return;
  list.innerHTML = INSTRUMENTS.filter((i) => i.category === category)
    .map((i) => {
      const q = feed.get(i.symbol)!;
      return `<li data-sym="${esc(i.symbol)}" class="${i.symbol === selected ? 'selected' : ''}">
        <span class="sym">${esc(i.symbol)}<small>${esc(i.name)}</small></span>
        <span class="price">${fmtPrice(q.price)} <small>${i.quoteCurrency}</small></span>
        <span class="src src-${q.source}" title="${esc(feed.unavailable.get(i.symbol) ?? `Updated ${new Date(q.updatedAt).toLocaleTimeString('en-GB')}`)}">${q.source === 'live' ? 'LIVE' : 'SIM'}</span>
      </li>`;
    })
    .join('');
  list.querySelectorAll<HTMLLIElement>('li').forEach((li) =>
    li.addEventListener('click', () => {
      selected = li.dataset.sym!;
      updatePriority();
      renderPrices();
    }),
  );
}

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
  const keyInput = view.querySelector<HTMLInputElement>('#key')!;
  const keyMsg = view.querySelector<HTMLElement>('#key-msg')!;
  const saveMsg = view.querySelector<HTMLElement>('#save-msg')!;
  view.querySelector('#save-key')!.addEventListener('click', () => {
    game.settings.apiKey = keyInput.value.trim();
    feed.resetKey();
    persist();
    keyMsg.textContent = 'Saved.';
    void feed.poll().then(render);
  });
  view.querySelector('#test-key')!.addEventListener('click', async () => {
    keyMsg.textContent = 'Testing…';
    try {
      keyMsg.textContent = (await testKey(keyInput.value.trim())) ? 'Key works.' : 'No price returned.';
    } catch (e) {
      keyMsg.textContent = `Key test failed: ${e instanceof Error ? e.message : e}`;
    }
  });
  view.querySelector('#export')!.addEventListener('click', () => {
    persist();
    const url = URL.createObjectURL(new Blob([exportSave(game)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'trading-game-save.json' });
    a.click();
    URL.revokeObjectURL(url);
  });
  view.querySelector<HTMLInputElement>('#import')!.addEventListener('change', async (ev) => {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const imported = parseSave(await file.text());
      imported.settings.apiKey ||= game.settings.apiKey; // exports leave the key out
      game = imported;
      feed = makeFeed();
      wireFeed();
      persist();
      render();
    } catch (e) {
      saveMsg.textContent = `Import failed: ${e instanceof Error ? e.message : e}`;
    }
  });
  view.querySelector('#reset')!.addEventListener('click', () => {
    const key = game.settings.apiKey;
    game = resetGame();
    game.settings.apiKey = key;
    feed = makeFeed();
    wireFeed();
    persist();
    render();
  });
}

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

let lastStatus = feed.status.kind;
function wireFeed() {
  updatePriority();
  feed.onChange(() => {
    if (feed.status.kind !== lastStatus) {
      lastStatus = feed.status.kind;
      const el = app.querySelector<HTMLElement>('#status');
      if (el) {
        el.className = `status status-${feed.status.kind}`;
        el.textContent = statusText(feed.status);
      }
    }
    renderPrices();
  });
}

wireFeed();
render();
void feed.poll();

// Simulated prices tick every few seconds; live polling spends credits as they free up.
setInterval(() => feed.simulate(), 3_000);
setInterval(() => {
  if (document.visibilityState === 'visible') void feed.poll();
}, 10_000);
setInterval(persist, 15_000);
window.addEventListener('beforeunload', persist);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && persist());
