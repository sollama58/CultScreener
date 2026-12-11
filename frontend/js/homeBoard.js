/* global api, utils, tokenTable, wallet, toast, boardShot, latencyTracker */
// The home page board (2026-12-11, the "Arcade board" redesign). One table replaces the five
// home tabs it grew out of: Diamond Hands, Performance, Tech, Emerging and vs SOL.
//
// Two controls drive it. The list tabs pick WHICH tokens (All, Watchlist, Tech, Emerging) and the
// "Rank by" row picks HOW they are ranked (Diamond Hands score, ATH or now since listing, vs SOL,
// held 3mo+, holders). Every list can be ranked every way, which the old tabs could not do (Tech
// and Emerging were random order, Performance and vs SOL always covered every token). The column
// being ranked by is highlighted; column headers sort too. The state lives in the URL hash
// (#list=tech&rank=ath) so a reload or a shared link opens the same board; the old tab hashes
// (#performance, #tech, #emerging, #versus) still land on their equivalent.
//
// Everything comes from one request, the conviction leaderboard every old tab already shared
// (tokenTable.loadBoard), plus the SOL/BTC benchmark prices for the vs SOL column.

const homeBoard = {
  pageSize: 25,
  currentPage: 1,
  list: 'all',
  sort: 'dh',
  dir: 'desc',
  _board: null,          // every curated token, shuffled once per load (unscored ones keep that order)
  _watch: null,          // the viewer's watchlist rows (curated or not), loaded on demand
  _rows: [],             // the current list after search and market cap filters, sorted
  benchmarks: { sol: null, btc: null },
  _loading: false,
  _loadFailed: false,
  _searchTimeout: null,
  _holderRefreshTimer: null,
  _holderRefreshTries: 0,

  LISTS: {
    all: { label: 'All', test: () => true },
    watchlist: { label: 'Watchlist', test: () => true },
    tech: { label: 'Tech', test: t => !!t.techCoin },
    emerging: { label: 'Emerging', test: t => !!t.emergingCult },
  },

  // Rank by: each lens is a sort key with its column. order is the Rank by row, left to right.
  LENSES: {
    dh: { label: 'Diamond Hands', col: 'DH score', title: 'The daily Diamond Hands score: how long holders hold for the token\'s age, with holder retention, trading activity and price momentum. The King of the Pill is the top score.' },
    ath: { label: 'ATH since listing', col: 'ATH since list', title: 'Market cap at its all-time high since HolDEX listed the token, against the market cap at listing' },
    now: { label: 'Now since listing', col: 'Now since list', title: 'Market cap now against the market cap when HolDEX listed the token' },
    vssol: { label: 'vs SOL', col: 'vs SOL', title: 'Price change over 24 hours minus SOL\'s price change over the same 24 hours' },
    held: { label: 'Held 3mo+', col: 'Held 3mo+', title: 'Share of the top 250 holders (>0.01% supply) who have held for 3 months or more. The bar splits them by how long they have held: 3mo+, 1-3mo, 1w-1mo, 1d-1w, under 1d.' },
    holders: { label: 'Holders', col: 'Holders', title: 'Holder count. Arrows show the change over the last 24h.' },
  },
  LENS_ORDER: ['dh', 'ath', 'now', 'vssol', 'held', 'holders'],

  // Columns left to right after # and Token. lens: the column is that lens (header click ranks by
  // it); wide: hidden on phones unless it is the column being ranked by, so a phone shows the
  // ranked column and Held 3mo+.
  COLUMNS: [
    { key: 'dh', lens: true, wide: true },
    { key: 'ath', lens: true, wide: true },
    { key: 'now', lens: true, wide: true, onlyWhenRanked: true },
    { key: 'vssol', lens: true, wide: true },
    { key: 'change24h', label: '24h', title: 'Price change over the last 24 hours', wide: true },
    { key: 'mcap', label: 'MCap', title: 'Market cap', wide: true },
    { key: 'holders', lens: true, wide: true },
    { key: 'held', lens: true },
  ],

  // ── values ──────────────────────────────────────────────

  athPct(t) {
    return tokenTable.athPct(t);
  },

  nowPct(t) {
    if (!(t.mcapAtAdded > 0) || !(t.marketCap > 0)) return null;
    return ((t.marketCap - t.mcapAtAdded) / t.mcapAtAdded) * 100;
  },

  vsSol(t) {
    const sol = this.benchmarks.sol?.priceChange24h;
    return t.priceChange24h != null && isFinite(t.priceChange24h) && sol != null ? t.priceChange24h - sol : null;
  },

  held(t) {
    const v = t.conviction && t.conviction['3m'];
    return typeof v === 'number' && isFinite(v) ? v : null;
  },

  value(t, key) {
    switch (key) {
      case 'dh': return t.diamondHandsScore != null && isFinite(t.diamondHandsScore) ? t.diamondHandsScore : null;
      case 'ath': return this.athPct(t);
      case 'now': return this.nowPct(t);
      case 'vssol': return this.vsSol(t);
      case 'held': return this.held(t);
      case 'holders': return t.holders > 0 ? t.holders : null;
      case 'mcap': return t.marketCap > 0 ? t.marketCap : null;
      case 'change24h': return t.priceChange24h != null && isFinite(t.priceChange24h) ? t.priceChange24h : null;
      default: return null;
    }
  },

  // Missing values go last in either direction, in the shuffled order they arrived in, so an
  // unscored token still gets a look instead of always trailing the same neighbour.
  sortRows(rows) {
    const dir = this.dir === 'asc' ? 1 : -1;
    const key = this.sort;
    return rows.sort((a, b) => {
      const va = this.value(a, key);
      const vb = this.value(b, key);
      if (va == null || vb == null) return (va == null) - (vb == null) || (a._originalIndex - b._originalIndex);
      return (va - vb) * dir || (a._originalIndex - b._originalIndex);
    });
  },

  // ── state in the URL ────────────────────────────────────

  LEGACY_HASH: {
    diamond: {},
    performance: { rank: 'ath' },
    versus: { rank: 'vssol' },
    tech: { list: 'tech' },
    emerging: { list: 'emerging' },
  },

  readHash() {
    const raw = (location.hash || '').replace(/^#/, '');
    let list = null;
    let rank = null;
    if (Object.prototype.hasOwnProperty.call(this.LEGACY_HASH, raw)) {
      ({ list = null, rank = null } = this.LEGACY_HASH[raw]);
    } else if (raw) {
      const q = new URLSearchParams(raw);
      list = q.get('list');
      rank = q.get('rank');
    }
    // Own keys only: #list=constructor must not find Object.prototype members.
    const own = (o, k) => k != null && Object.prototype.hasOwnProperty.call(o, k);
    // A watchlist link opens All for a visitor with no wallet; the tab asks them to connect.
    if (own(this.LISTS, list) && !(list === 'watchlist' && !this.viewer())) this.list = list;
    if (own(this.LENSES, rank)) { this.sort = rank; this.dir = 'desc'; }
  },

  writeHash() {
    const parts = [];
    if (this.list !== 'all') parts.push(`list=${this.list}`);
    if (this.sort !== 'dh' && this.LENSES[this.sort]) parts.push(`rank=${this.sort}`);
    const hash = parts.length ? `#${parts.join('&')}` : '';
    if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash);
  },

  viewer() {
    return typeof wallet !== 'undefined' && wallet.viewerAddress ? wallet.viewerAddress() : null;
  },

  // ── init and loading ────────────────────────────────────

  init() {
    this.root = document.getElementById('board');
    if (!this.root) return;
    this.readHash();
    this.renderTabs();
    this.renderLenses();
    this.renderHead();
    this.bind();
    this.loadData();
    this.loadBenchmarks();

    const reloadWatch = () => {
      this._watch = null;
      if (this.list === 'watchlist') this.loadData();
    };
    window.addEventListener('walletConnected', reloadWatch);
    window.addEventListener('walletLinked', reloadWatch);
    window.addEventListener('walletDisconnected', () => {
      this._watch = null;
      if (this.list === 'watchlist') this.setList('all');
      else this.renderTabs();
    });
    window.addEventListener('hashchange', () => {
      const before = `${this.list}|${this.sort}`;
      this.readHash();
      if (`${this.list}|${this.sort}` === before) return;
      this.currentPage = 1;
      this.renderTabs();
      this.renderLenses();
      this.loadData();
    });
  },

  bind() {
    const tabs = this.root.querySelector('#board-tabs');
    tabs.addEventListener('click', (e) => {
      const b = e.target.closest('[data-list]');
      // The tabs are redrawn, so focus moves to the new one to keep arrow keys working.
      if (b) this.setList(b.dataset.list, { focus: true });
    });
    // Arrow keys move along the list tabs (role=tablist).
    tabs.addEventListener('keydown', (e) => {
      const keys = Object.keys(this.LISTS);
      const at = keys.indexOf(this.list);
      let next = null;
      if (e.key === 'ArrowRight') next = keys[(at + 1) % keys.length];
      else if (e.key === 'ArrowLeft') next = keys[(at - 1 + keys.length) % keys.length];
      else if (e.key === 'Home') next = keys[0];
      else if (e.key === 'End') next = keys[keys.length - 1];
      if (!next) return;
      e.preventDefault();
      this.setList(next, { focus: true });
    });

    this.root.querySelector('#board-lenses').addEventListener('click', (e) => {
      const b = e.target.closest('[data-lens]');
      if (b) this.setSort(b.dataset.lens, { fromLens: true });
    });

    const search = this.root.querySelector('#board-search');
    search.addEventListener('input', () => {
      clearTimeout(this._searchTimeout);
      this._searchTimeout = setTimeout(() => { this.currentPage = 1; this.renderRows(); }, 250);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || document.activeElement?.isContentEditable) return;
      e.preventDefault();
      search.focus();
    });
    this.root.querySelector('#board-mcap').addEventListener('change', () => { this.currentPage = 1; this.renderRows(); });
    this.root.querySelector('#board-share').addEventListener('click', () => this.share());

    const prev = this.root.querySelector('#board-prev');
    const next = this.root.querySelector('#board-next');
    prev.addEventListener('click', () => this.goToPage(this.currentPage - 1));
    next.addEventListener('click', () => this.goToPage(this.currentPage + 1));
    this.root.querySelector('#board-pages').addEventListener('click', (e) => {
      const b = e.target.closest('[data-page]');
      if (b) this.goToPage(Number(b.dataset.page));
    });

    tokenTable.bind(this.root.querySelector('#board-body'));
  },

  setList(list, opts = {}) {
    if (!this.LISTS[list]) return;
    if (list === 'watchlist' && !this.viewer()) {
      if (typeof toast !== 'undefined') toast.info('Connect your wallet to see your watchlist');
      if (typeof wallet !== 'undefined' && wallet.connect) wallet.connect();
      return;
    }
    this.list = list;
    this.currentPage = 1;
    this.renderTabs();
    if (opts.focus) this.root.querySelector(`#board-tabs [data-list="${list}"]`)?.focus();
    this.writeHash();
    // After a failed load, picking a tab tries again (the error row says so).
    if (!this._board || (list === 'watchlist' && !this._watch)) this.loadData();
    else this.renderRows();
  },

  // A lens button always ranks best first; a column header flips the order when it is already
  // the one ranked by.
  setSort(key, opts = {}) {
    if (this.sort === key && !opts.fromLens) {
      this.dir = this.dir === 'desc' ? 'asc' : 'desc';
    } else {
      this.sort = key;
      this.dir = 'desc';
    }
    this.currentPage = 1;
    this.renderLenses();
    this.renderHead();
    this.writeHash();
    if (!this._board) this.loadData();
    else this.renderRows();
  },

  setStatus(text, state) {
    const el = this.root.querySelector('#board-status');
    if (!el) return;
    el.textContent = text;
    el.parentElement.classList.toggle('loading', state === 'loading');
    el.parentElement.classList.toggle('error', state === 'error');
  },

  async loadData() {
    if (this._loading) { this._pendingReload = true; return; }
    this._loading = true;
    this._pendingReload = false;
    const t0 = performance.now();
    let ok = true;
    const body = this.root.querySelector('#board-body');
    if (!this._board || (this.list === 'watchlist' && !this._watch)) {
      this.setStatus('LOADING', 'loading');
      body.innerHTML = `<tr class="loading-row"><td colspan="${this.colCount()}"><div class="loading-state"><div class="loading-spinner"></div><span>Loading the board...</span></div></td></tr>`;
    }
    try {
      if (!this._board) {
        const result = await tokenTable.loadBoard();
        const all = result.tokens; // a fresh array, not the cached one
        for (let i = all.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [all[i], all[j]] = [all[j], all[i]];
        }
        all.forEach((t, i) => { t._originalIndex = i; });
        this._board = all;
        if (all.some(t => !t.holders)) this._scheduleHolderRefresh();
      }
      if (this.list === 'watchlist' && !this._watch) await this.loadWatchlist();
      this._loadFailed = false;
      this.renderTabs();
      this.renderRows();
      this.setStatus('LIVE');
    } catch (err) {
      ok = false;
      this._loadFailed = true;
      console.error('Board load error:', err && err.message);
      this.setStatus('ERROR', 'error');
      body.innerHTML = `<tr class="empty-row"><td colspan="${this.colCount()}"><div class="tt-empty"><strong>Could not load the board</strong><span>Pick a tab to try again.</span></div></td></tr>`;
    } finally {
      this._loading = false;
      if (typeof latencyTracker !== 'undefined') latencyTracker.record('homeBoard.loadData', performance.now() - t0, ok, 'frontend');
      if (this._pendingReload) {
        this._pendingReload = false;
        this.loadData();
      }
    }
  },

  // The viewer's watchlist: curated tokens come from the board with every figure; anything else
  // they saved gets name, logo, price and market cap from the batch endpoint.
  async loadWatchlist() {
    const viewer = this.viewer();
    if (!viewer) { this._watch = []; return; }
    const data = await api.watchlist.get(viewer);
    const saved = data?.tokens || [];
    const byMint = new Map(this._board.map(t => [t.mintAddress, t]));
    const rows = [];
    const missing = [];
    saved.forEach((s, i) => {
      const mint = s.mint;
      if (!mint) return;
      const b = byMint.get(mint);
      if (b) { rows.push(b); return; }
      const row = {
        mintAddress: mint,
        address: mint,
        name: s.name || `${mint.slice(0, 4)}...${mint.slice(-4)}`,
        symbol: s.symbol || '',
        logoUri: s.logoUri || s.logo_uri || null,
        marketCap: null,
        conviction: {},
        _originalIndex: this._board.length + i,
      };
      rows.push(row);
      missing.push(row);
    });
    if (missing.length) {
      try {
        const batch = await api.tokens.getBatch(missing.map(t => t.mintAddress));
        const found = new Map((Array.isArray(batch) ? batch : []).filter(Boolean).map(d => [d.address || d.mintAddress, d]));
        missing.forEach(t => {
          const d = found.get(t.mintAddress);
          if (!d) return;
          t.name = d.name || t.name;
          t.symbol = d.symbol || t.symbol;
          t.logoUri = d.logoUri || d.logoURI || t.logoUri;
          t.price = d.price ?? null;
          t.marketCap = d.marketCap ?? null;
          t.priceChange24h = d.priceChange24h ?? null;
          t.conviction = d.conviction || {};
        });
      } catch (_) { /* names and prices for uncurated saves are best-effort */ }
    }
    this._watch = rows;
  },

  async loadBenchmarks() {
    try {
      const b = await api.tokens.benchmarks();
      if (b && typeof b === 'object') {
        this.benchmarks = { sol: b.sol || null, btc: b.btc || null, updatedAt: b.updatedAt || null };
      }
    } catch (err) {
      console.warn('[homeBoard] benchmarks failed:', err && err.message);
    }
    this.renderBench();
    if (this._board) this.renderRows();
  },

  // Holder counts for newly curated tokens fill in once the worker job runs: re-fetch the board at
  // most twice, quietly, and patch holders in place (no reshuffle, no spinner).
  _scheduleHolderRefresh() {
    if (this._holderRefreshTimer || this._holderRefreshTries >= 2) return;
    this._holderRefreshTimer = setTimeout(() => {
      this._holderRefreshTimer = null;
      if (document.hidden) {
        document.addEventListener('visibilitychange', () => this._scheduleHolderRefresh(), { once: true });
        return;
      }
      void this._refreshHolders();
    }, 8000);
  },

  async _refreshHolders() {
    if (!this._board) return;
    this._holderRefreshTries++;
    try {
      const result = await tokenTable.loadBoard({ fresh: true });
      const byMint = new Map((result?.tokens || []).map(t => [t.mintAddress, t]));
      let changed = false;
      this._board.forEach(t => {
        const f = byMint.get(t.mintAddress);
        if (f && f.holders && f.holders !== t.holders) {
          t.holders = f.holders;
          t.holderVelocity = f.holderVelocity;
          changed = true;
        }
      });
      if (changed && !this._loading) this.renderRows();
      if (this._board.some(t => !t.holders)) this._scheduleHolderRefresh();
    } catch (_) { /* best-effort */ }
  },

  // ── rendering ───────────────────────────────────────────

  listRows(list) {
    if (list === 'watchlist') return this._watch ? this._watch.slice() : [];
    const test = this.LISTS[list].test;
    return (this._board || []).filter(test);
  },

  renderTabs() {
    const el = this.root.querySelector('#board-tabs');
    const html = Object.keys(this.LISTS).map(k => {
      const on = this.list === k;
      let n = '';
      if (k === 'watchlist') n = this._watch ? this._watch.length : '';
      else if (this._board) n = this.listRows(k).length;
      return `<button type="button" class="board-tab${on ? ' on' : ''}" role="tab" id="board-tab-${k}" data-list="${k}" aria-selected="${on}" aria-controls="board-panel" tabindex="${on ? 0 : -1}">${this.LISTS[k].label}${n !== '' ? `<span class="board-tab-n">${n}</span>` : ''}</button>`;
    }).join('');
    el.innerHTML = html;
    const fact = document.getElementById('home-fact-count');
    if (fact && this._board) fact.textContent = this._board.length.toLocaleString();
    this.root.querySelector('#board-panel')?.setAttribute('aria-labelledby', `board-tab-${this.list}`);
  },

  renderLenses() {
    const el = this.root.querySelector('#board-lenses');
    el.innerHTML = this.LENS_ORDER.map(k => {
      const on = this.sort === k;
      return `<button type="button" class="board-lens${on ? ' on' : ''}" data-lens="${k}" aria-pressed="${on}" title="${tokenTable.esc(this.LENSES[k].title)}">${this.LENSES[k].label}</button>`;
    }).join('');
    this.renderShare();
    this.renderBench();
  },

  // SOL and BTC beside the Rank by row while ranking vs SOL: the figure the column subtracts.
  renderBench() {
    const el = this.root && this.root.querySelector('#board-bench');
    if (!el) return;
    const sol = this.benchmarks.sol;
    if (this.sort !== 'vssol' || !sol) { el.hidden = true; el.innerHTML = ''; return; }
    const btc = this.benchmarks.btc;
    const fmt = (b, label) => (b && b.priceChange24h != null
      ? `<span class="board-bench-item"><b>${label}</b> ${utils.formatPrice(b.price, 2)} ${tokenTable.pct(b.priceChange24h)}</span>` : '');
    el.innerHTML = fmt(sol, 'SOL') + fmt(btc, 'BTC');
    el.hidden = false;
  },

  visibleColumns() {
    return this.COLUMNS.filter(c => !c.onlyWhenRanked || this.sort === c.key);
  },

  colCount() {
    return this.visibleColumns().length + 2;
  },

  renderHead() {
    const head = this.root.querySelector('#board-head');
    const cols = this.visibleColumns();
    head.innerHTML = '<tr><th scope="col" class="cell-rank">#</th><th scope="col" class="cell-token">Token</th>' + cols.map(c => {
      const lens = c.lens ? this.LENSES[c.key] : null;
      const label = lens ? lens.col : c.label;
      const title = lens ? lens.title : c.title;
      const on = this.sort === c.key;
      const cls = ['board-th', `col-${c.key}`, c.wide && !on ? 'col-wide' : '', on ? 'on' : ''].filter(Boolean).join(' ');
      const arrow = on ? `<span class="board-arrow" aria-hidden="true">${this.dir === 'desc' ? '▼' : '▲'}</span>` : '';
      return `<th scope="col" class="${cls}" data-sort="${c.key}" title="${tokenTable.esc(title)}"${on ? ` aria-sort="${this.dir === 'asc' ? 'ascending' : 'descending'}"` : ''}>${label}${arrow}</th>`;
    }).join('') + '</tr>';
    head.querySelectorAll('th[data-sort]').forEach(th => {
      tokenTable.bindSortHeader(th, () => this.setSort(th.dataset.sort));
    });
  },

  filters() {
    const q = (this.root.querySelector('#board-search').value || '').trim().toLowerCase();
    const range = this.root.querySelector('#board-mcap').value || '';
    const [lo, hi] = range ? range.split('-').map(v => (v === '' ? null : Number(v))) : [null, null];
    return { q, lo, hi };
  },

  renderRows() {
    if (this._loadFailed && !this._board) return;
    const { q, lo, hi } = this.filters();
    let rows = this.listRows(this.list);
    if (q) {
      rows = rows.filter(t =>
        (t.name || '').toLowerCase().includes(q) ||
        (t.symbol || '').toLowerCase().includes(q) ||
        (t.mintAddress || '').toLowerCase().includes(q));
    }
    if (lo != null) rows = rows.filter(t => t.marketCap != null && t.marketCap >= lo);
    if (hi != null) rows = rows.filter(t => t.marketCap != null && t.marketCap <= hi);
    this._rows = this.sortRows(rows);
    const pages = Math.max(1, Math.ceil(this._rows.length / this.pageSize));
    if (this.currentPage > pages) this.currentPage = pages;
    this.renderBody();
    this.renderPagination();
    const clear = this.root.querySelector('#board-search');
    clear.classList.toggle('has-value', !!q);
  },

  cell(t, c) {
    switch (c.key) {
      case 'dh': {
        const v = this.value(t, 'dh');
        return v == null
          ? '<span class="tt-na" title="Not scored yet: too young, too few holders, or no fresh holder snapshot">--</span>'
          : `<span class="board-score">${v.toFixed(1)}</span>`;
      }
      case 'ath': {
        const v = this.athPct(t);
        return v == null ? tokenTable.dash() : tokenTable.pct(v, { digits: 0, title: t.mcapAth ? `ATH MCap: ${utils.formatNumber(t.mcapAth, '$')}` : '' });
      }
      case 'now': {
        const v = this.nowPct(t);
        return v == null ? tokenTable.dash() : tokenTable.pct(v, { digits: 0, title: t.mcapAtAdded ? `MCap at listing: ${utils.formatNumber(t.mcapAtAdded, '$')}` : '' });
      }
      case 'vssol': {
        const v = this.vsSol(t);
        return v == null ? tokenTable.dash() : tokenTable.pct(v, { digits: Math.abs(v) >= 100 ? 0 : 1, title: '24h change minus SOL\'s 24h change' });
      }
      case 'change24h': return tokenTable.change(t.priceChange24h, '24h');
      case 'mcap': return t.marketCap ? `<span class="num">${utils.formatNumber(t.marketCap, '$')}</span>` : tokenTable.dash();
      case 'holders': return tokenTable.holdersWithVelocity(t);
      case 'held': return tokenTable.dhCell(t);
      default: return '';
    }
  },

  renderBody() {
    const body = this.root.querySelector('#board-body');
    const cols = this.visibleColumns();
    if (!this._rows.length) {
      const { q, lo, hi } = this.filters();
      const filtered = q || lo != null || hi != null;
      let msg;
      if (filtered) msg = ['No tokens match', 'Clear the search or the market cap filter.'];
      else if (this.list === 'watchlist') msg = ['Your watchlist is empty', 'Open a token and tap the star to add it here.'];
      else msg = ['Nothing here yet', 'No curated tokens are in this list yet.'];
      body.innerHTML = tokenTable.emptyRow(this.colCount(), msg[0], msg[1]);
      return;
    }
    const start = (this.currentPage - 1) * this.pageSize;
    const page = this._rows.slice(start, start + this.pageSize);
    // The rank is the position in this ranking; tokens with no value for it are listed after,
    // without a number, so a missing figure is never presented as a placing.
    body.innerHTML = page.map((t, i) => {
      if (!tokenTable.mintOf(t)) return '';
      const ranked = this.value(t, this.sort) != null;
      const rank = start + i + 1;
      const rankCell = ranked ? tokenTable.rankCell(rank) : '<td class="cell-rank"><span class="tt-rank tt-rank-none" title="No figure for this ranking yet">-</span></td>';
      return `<tr ${tokenTable.rowAttrs(t)}>${rankCell}${tokenTable.tokenCell(t)}` + cols.map(c => {
        const on = this.sort === c.key;
        const cls = ['board-td', `col-${c.key}`, c.wide && !on ? 'col-wide' : '', on ? 'on' : ''].filter(Boolean).join(' ');
        return `<td class="${cls}">${this.cell(t, c)}</td>`;
      }).join('') + '</tr>';
    }).join('');
    tokenTable.markKing(body);
  },

  renderPagination() {
    const wrap = this.root.querySelector('#board-pagination');
    const total = this._rows.length;
    const pages = Math.max(1, Math.ceil(total / this.pageSize));
    wrap.hidden = pages <= 1;
    this.root.querySelector('#board-prev').disabled = this.currentPage <= 1;
    this.root.querySelector('#board-next').disabled = this.currentPage >= pages;
    const items = [];
    for (let p = 1; p <= pages; p++) {
      if (p === 1 || p === pages || Math.abs(p - this.currentPage) <= 1) {
        items.push(`<button type="button" class="page-tab${p === this.currentPage ? ' active' : ''}" data-page="${p}"${p === this.currentPage ? ' aria-current="page"' : ''}>${p}</button>`);
      } else if (items[items.length - 1] !== '<span class="page-ellipsis">...</span>') {
        items.push('<span class="page-ellipsis">...</span>');
      }
    }
    this.root.querySelector('#board-pages').innerHTML = items.join('');
    const start = total ? (this.currentPage - 1) * this.pageSize + 1 : 0;
    this.root.querySelector('#board-page-info').textContent = `${start}-${Math.min(total, this.currentPage * this.pageSize)} of ${total}`;
  },

  goToPage(p) {
    const pages = Math.max(1, Math.ceil(this._rows.length / this.pageSize));
    if (p < 1 || p > pages || p === this.currentPage) return;
    this.currentPage = p;
    this.renderBody();
    this.renderPagination();
    this.root.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },

  // ── share ───────────────────────────────────────────────
  // One share image for every ranking (boardShot.js): the Top 10 of the board as the viewer sees
  // it (list tab, ranking and direction, search, market cap filter), top three on big cards, and
  // the ranking named in the title. Tokens with no figure for the ranking are left out, as the
  // table leaves them unnumbered.

  // How the image's title names the ranking: the lens label, or the column for 24h and MCap
  rankLabel(key = this.sort) {
    if (this.LENSES[key]) return this.LENSES[key].label;
    return { change24h: '24h change', mcap: 'Market cap' }[key] || key;
  },

  renderShare() {
    const share = this.root && this.root.querySelector('#board-share');
    if (!share) return;
    share.hidden = false;
    share.title = `Share an image of the Top 10 by ${this.rankLabel()}`;
  },

  shareSpec() {
    const list = this._rows.filter(t => this.value(t, this.sort) != null)
      .map(t => ({ ...t, _v: this.value(t, this.sort) }));
    const scope = [this.list === 'all' ? 'All tokens' : this.list === 'watchlist' ? 'My watchlist' : this.LISTS[this.list].label];
    const { q, lo, hi } = this.filters();
    const mcap = this.root.querySelector('#board-mcap');
    if (lo != null || hi != null) scope.push(mcap.options[mcap.selectedIndex]?.text || 'MCap filter');
    if (q) scope.push('Filtered');
    let note = '';
    const sol = this.benchmarks.sol?.priceChange24h;
    if (this.sort === 'vssol' && sol != null && isFinite(sol)) {
      note = `vs SOL = 24h change minus SOL's (SOL ${sol >= 0 ? '+' : ''}${Number(sol).toFixed(1)}%)`;
    } else if (this.sort === 'ath' || this.sort === 'now') {
      note = 'Market cap against its market cap when HolDEX listed it';
    } else if (this.sort === 'held') {
      note = 'Share of the top 250 holders who have held 3 months or more';
    }
    return { list, key: this.sort, rankLabel: this.rankLabel(), asc: this.dir === 'asc', scope: scope.join(' · '), note };
  },

  share() {
    if (typeof boardShot === 'undefined' || typeof chartShot === 'undefined') return;
    const spec = this.shareSpec();
    if (!spec.list.length) {
      if (typeof toast !== 'undefined') toast.error('Nothing to share yet: no token in this list has a figure for this ranking');
      return;
    }
    boardShot.open(spec, this.root.querySelector('#board-share'));
  },
};

document.addEventListener('DOMContentLoaded', () => homeBoard.init());
