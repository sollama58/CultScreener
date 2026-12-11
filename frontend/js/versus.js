/* global api, apiCache, utils, tokenTable, chartShot, versusShot */

const versusPage = {
  tokens: [],
  benchmarks: { sol: null, btc: null },
  _loaded: false,
  _loading: false,
  _searchTimeout: null,
  _sortField: 'vsSol',
  _sortDir: 'desc',

  init() {
    if (this._loaded) return;
    this._loaded = true;
    this.bindSearch();
    this.bindSortHeaders();
    const btnShare = document.getElementById('versus-share-btn');
    if (btnShare) btnShare.addEventListener('click', () => this.share());
    this.loadData();
  },

  bindSearch() {
    const search = document.getElementById('versus-search');
    if (!search) return;
    search.addEventListener('input', () => {
      clearTimeout(this._searchTimeout);
      this._searchTimeout = setTimeout(() => this.render(), 300);
    });
  },

  bindSortHeaders() {
    const table = document.getElementById('versus-table');
    if (!table) return;
    table.querySelectorAll('th[data-sort]').forEach(th => {
      th.style.cursor = 'pointer';
      tokenTable.bindSortHeader(th, () => {
        const field = th.dataset.sort;
        if (this._sortField === field) {
          this._sortDir = this._sortDir === 'desc' ? 'asc' : 'desc';
        } else {
          this._sortField = field;
          this._sortDir = 'desc';
        }
        this.updateSortIndicators();
        this.render();
      });
    });
    this.updateSortIndicators();
  },

  updateSortIndicators() {
    const table = document.getElementById('versus-table');
    if (!table) return;
    table.querySelectorAll('th[data-sort]').forEach(th => {
      const arrow = th.querySelector('.sort-arrow');
      th.classList.remove('active-sort');
      if (arrow) arrow.className = 'sort-arrow';
      const active = th.dataset.sort === this._sortField;
      tokenTable.setSortState(th, active ? this._sortDir : null);
      if (active) {
        th.classList.add('active-sort');
        if (arrow) arrow.classList.add(this._sortDir);
      }
    });
  },

  async loadData() {
    const tbody = document.getElementById('versus-table-body');
    const statusEl = document.getElementById('versus-status-text');
    if (!tbody || this._loading) return;
    this._loading = true;

    if (statusEl) {
      statusEl.textContent = 'LOADING...';
      statusEl.parentElement.classList.add('loading');
    }

    tbody.innerHTML = `
      <tr class="loading-row">
        <td colspan="8">
          <div class="loading-state">
            <div class="loading-spinner"></div>
            <span>Fetching performance data...</span>
          </div>
        </td>
      </tr>
    `;

    try {
      // Fetch benchmarks directly (bypasses apiCache) when we have no valid data yet,
      // so a stale frontend-cache entry with all-null values can't permanently block us.
      const benchmarksFetch = this._benchmarksComplete()
        ? api.tokens.benchmarks()
        : api.request('/api/tokens/benchmarks');

      const [leaderboard, benchmarks] = await Promise.all([
        tokenTable.loadBoard(),
        // A failed benchmark fetch still lets the table load; the retry below fills the prices
        benchmarksFetch.catch(err => { console.warn('[versusPage] benchmarks failed:', err && err.message); return null; }),
      ]);

      this._mergeBenchmarks(benchmarks);
      this.tokens = [...(leaderboard?.tokens || [])];

      this.renderBenchmarkBar();
      this.renderPodium();
      this.render();
      this._retryBenchmarksIfMissing();

      if (statusEl) {
        // Liveness, not the SOL figure. This pill used to repeat the benchmark bar's
        // "SOL +1.85% 24h" about 380px below it, which duplicated a number that already had its
        // price alongside it up there, and cost the view its only connection indicator.
        statusEl.textContent = 'LIVE';
        statusEl.parentElement.classList.remove('loading', 'error');
      }
    } catch (err) {
      console.error('[versusPage] load error:', err);
      if (statusEl) {
        statusEl.textContent = 'ERROR';
        statusEl.parentElement.classList.remove('loading');
        statusEl.parentElement.classList.add('error');
      }
      tbody.innerHTML = `
        <tr class="empty-row">
          <td colspan="8">
            <div class="empty-state">
              <span>Failed to load performance data. Select the tab again to retry.</span>
            </div>
          </td>
        </tr>
      `;
    } finally {
      this._loading = false;
    }
  },

  _benchmarksComplete() {
    return this.benchmarks.sol?.priceChange24h != null && this.benchmarks.btc?.priceChange24h != null;
  },

  // Takes each asset that came back with a 24h change and keeps the one already held otherwise:
  // when an upstream is briefly down the API can answer with nulls, and those should not wipe
  // out good prices and turn every vs SOL / vs BTC cell into --.
  _mergeBenchmarks(fresh) {
    const next = { ...this.benchmarks };
    for (const asset of ['sol', 'btc']) {
      if (fresh && fresh[asset] && fresh[asset].priceChange24h != null) next[asset] = fresh[asset];
    }
    this.benchmarks = next;
  },

  // The prices used to load once: if that answer had no SOL or BTC figures, the tab showed --
  // until a full page reload (re-selecting the tab only retried when the table was empty).
  // Now a missing benchmark is fetched again after 15s, 30s and 60s, and on each revisit.
  _benchmarkRetryDelays: [15000, 30000, 60000],
  _benchmarkRetry: 0,
  _benchmarkTimer: null,

  _retryBenchmarksIfMissing() {
    clearTimeout(this._benchmarkTimer);
    this._benchmarkTimer = null;
    if (this._benchmarksComplete()) {
      this._benchmarkRetry = 0;
      return;
    }
    const delay = this._benchmarkRetryDelays[this._benchmarkRetry];
    if (delay == null) return;
    this._benchmarkRetry++;
    this._benchmarkTimer = setTimeout(() => this.refreshBenchmarks(), delay);
  },

  async refreshBenchmarks() {
    clearTimeout(this._benchmarkTimer);
    this._benchmarkTimer = null;
    if (this._loading || this._refreshingBenchmarks) return;
    this._refreshingBenchmarks = true;
    try {
      const had = this._benchmarksComplete();
      this._mergeBenchmarks(await api.request('/api/tokens/benchmarks'));
      if (!had) {
        this.renderBenchmarkBar();
        this.renderPodium();
        this.render();
      }
    } catch (err) {
      console.warn('[versusPage] benchmark retry failed:', err && err.message);
    } finally {
      this._refreshingBenchmarks = false;
    }
    this._retryBenchmarksIfMissing();
  },

  renderBenchmarkBar() {
    const bar = document.getElementById('versus-benchmark-bar');
    if (!bar) return;

    const fmt = (v) => {
      if (v == null) return '<span class="vs-na">--</span>';
      const sign = v >= 0 ? '+' : '';
      const cls = v >= 0 ? 'vs-pos' : 'vs-neg';
      return `<span class="${cls}">${sign}${v.toFixed(2)}%</span>`;
    };

    const solPrice  = this.benchmarks.sol?.price;
    const btcPrice  = this.benchmarks.btc?.price;
    const solPct    = this.benchmarks.sol?.priceChange24h;
    const btcPct    = this.benchmarks.btc?.priceChange24h;
    const updatedAt = this.benchmarks.updatedAt;

    const ageLabel = (() => {
      if (!updatedAt) return '';
      const mins = Math.round((Date.now() - updatedAt) / 60000);
      if (mins < 1)  return 'updated just now';
      if (mins < 60) return `updated ${mins}m ago`;
      const hrs = Math.round(mins / 60);
      return `updated ${hrs}h ago`;
    })();

    bar.innerHTML = `
      <div class="benchmark-pill">
        <span class="benchmark-label">SOL</span>
        <span class="benchmark-price">${solPrice != null ? utils.formatPrice(solPrice, 2) : '--'}</span>
        <span class="benchmark-change">${fmt(solPct)}</span>
      </div>
      <div class="benchmark-divider"></div>
      <div class="benchmark-pill">
        <span class="benchmark-label">BTC</span>
        <span class="benchmark-price">${btcPrice != null ? utils.formatPrice(btcPrice, 2) : '--'}</span>
        <span class="benchmark-change">${fmt(btcPct)}</span>
      </div>
      ${ageLabel ? `<span class="benchmark-age">${ageLabel}</span>` : ''}
    `;
  },

  // Returns the tokens sorted by the current sort field, optionally filtered by search
  _getSorted(filterQuery) {
    const solPct = this.benchmarks.sol?.priceChange24h ?? null;
    const btcPct = this.benchmarks.btc?.priceChange24h ?? null;

    let list = this.tokens.map(t => ({
      ...t,
      _vsSol: (t.priceChange24h != null && solPct != null) ? t.priceChange24h - solPct : null,
      _vsBtc: (t.priceChange24h != null && btcPct != null) ? t.priceChange24h - btcPct : null,
    }));

    if (filterQuery) {
      const q = filterQuery.toLowerCase();
      list = list.filter(t =>
        (t.name || '').toLowerCase().includes(q) ||
        (t.symbol || '').toLowerCase().includes(q)
      );
    }

    const dir = this._sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      let va, vb;
      switch (this._sortField) {
        case 'vsSol':     va = a._vsSol;         vb = b._vsSol;         break;
        case 'vsBtc':     va = a._vsBtc;         vb = b._vsBtc;         break;
        case 'change24h': va = a.priceChange24h; vb = b.priceChange24h; break;
        case 'mcap':      va = a.marketCap ?? 0; vb = b.marketCap ?? 0; break;
        case 'holders':   va = a.holders   ?? 0; vb = b.holders   ?? 0; break;
        default: return 0;
      }
      // Null/missing values always sort last regardless of direction
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va - vb) * dir;
    });

    return list;
  },

  // The three best performers against SOL, whatever column the table is sorted by. The podium
  // and the share image used to take the table's order, so after a re-sort they put the medals
  // on the worst performers or the biggest market caps.
  _getTop(n) {
    return this._getSorted(null)
      .filter(t => t._vsSol != null)
      .sort((a, b) => b._vsSol - a._vsSol)
      .slice(0, n);
  },

  _getTop3() {
    return this._getTop(3);
  },

  renderPodium() {
    const podium = document.getElementById('versus-podium');
    if (!podium) return;

    const top3 = this._getTop3();

    if (top3.length === 0) {
      podium.style.display = 'none';
      return;
    }

    const defaultLogo = utils.getDefaultLogo();
    const medals = ['🥇', '🥈', '🥉'];
    const labelClass = ['podium-gold', 'podium-silver', 'podium-bronze'];

    // Order: 2nd | 1st | 3rd for visual podium layout
    const displayOrder = [top3[1], top3[0], top3[2]].filter(Boolean);
    const displayMedals = top3[1] ? [medals[1], medals[0], medals[2]] : [medals[0], medals[2]].filter((_, i) => displayOrder[i]);
    const displayClass  = top3[1] ? [labelClass[1], labelClass[0], labelClass[2]] : [labelClass[0], labelClass[2]].filter((_, i) => displayOrder[i]);

    podium.style.display = 'flex';
    podium.innerHTML = displayOrder.map((token, i) => {
      const sign = token._vsSol >= 0 ? '+' : '';
      const logoSrc = utils.escapeHtml(utils.proxyImageUrl(token.logoUri || token.logoURI) || defaultLogo);
      const safeName = utils.escapeHtml(token.name || token.symbol || '');
      const safeAddr = utils.escapeHtml(token.mintAddress || token.address || '');
      return `
        <div class="podium-card ${displayClass[i]}" data-navigate="${safeAddr}" style="cursor:pointer;">
          <div class="podium-medal">${displayMedals[i]}</div>
          <img class="podium-logo" src="${logoSrc}" alt="${utils.escapeHtml(token.symbol || '')}"
               data-fallback="${utils.escapeHtml(defaultLogo)}">
          <div class="podium-name">${safeName}</div>
          <div class="podium-vs ${token._vsSol >= 0 ? 'vs-pos' : 'vs-neg'}">
            ${sign}${token._vsSol.toFixed(2)}% vs SOL
          </div>
          <div class="podium-raw ${token.priceChange24h >= 0 ? 'vs-pos' : 'vs-neg'}">
            ${token.priceChange24h >= 0 ? '+' : ''}${(token.priceChange24h || 0).toFixed(2)}% 24h
          </div>
        </div>
      `;
    }).join('');

    this.bindNavigation(podium);
    utils.bindImageFallbacks(podium);
  },

  render() {
    const tbody = document.getElementById('versus-table-body');
    if (!tbody) return;
    tokenTable.bind(tbody);

    const search = document.getElementById('versus-search');
    const query = search ? search.value.trim() : '';
    const sorted = this._getSorted(query);

    if (sorted.length === 0) {
      tbody.innerHTML = query
        ? tokenTable.emptyRow(8, 'No matches', 'No tokens match your search.')
        : tokenTable.emptyRow(8, 'No data yet', 'No tokens with price data yet.');
      return;
    }

    const solPct = this.benchmarks.sol?.priceChange24h ?? null;
    const btcPct = this.benchmarks.btc?.priceChange24h ?? null;
    const noData = '<span class="tt-na">no data</span>';


    tbody.innerHTML = sorted.map((token, index) => {
      if (!tokenTable.mintOf(token)) return '';
      const vsSol = token._vsSol != null ? tokenTable.pct(token._vsSol, { pill: true }) : (solPct == null ? tokenTable.dash() : noData);
      const vsBtc = token._vsBtc != null ? tokenTable.pct(token._vsBtc) : (btcPct == null ? tokenTable.dash() : noData);
      return `
        <tr ${tokenTable.rowAttrs(token)}>
          ${tokenTable.rankCell(index + 1)}
          ${tokenTable.tokenCell(token)}
          <td class="cell-change">${tokenTable.pct(token.priceChange24h)}</td>
          <td class="cell-vs-sol">${vsSol}</td>
          <td class="cell-vs-btc">${vsBtc}</td>
          <td class="cell-mcap num">${utils.formatNumber(token.marketCap, '$')}</td>
          <td class="cell-updated">${tokenTable.holders(token)}</td>
          <td class="cell-dist">${tokenTable.dhCell(token)}</td>
        </tr>`;
    }).join('');
  },

  // Click-to-open for anything carrying data-navigate. The podium cards used to do this with an
  // inline onclick="window.location.href=...", which the site's CSP refuses for want of
  // 'unsafe-inline' in script-src - so the cards looked clickable and did nothing.
  bindNavigation(root) {
    root.querySelectorAll('[data-navigate]').forEach(el => {
      el.addEventListener('click', () => {
        const mint = el.dataset.navigate;
        if (mint) window.location.href = `token.html?mint=${encodeURIComponent(mint)}`;
      });
      el.style.cursor = 'pointer';
    });
  },


  // The share dialog: a preview of the image, Top 3 or Top 10, and copy, download and native
  // share (phones). Drawn by versusShot.js in the same dialog as the King of the Pill share.
  share() {
    if (typeof versusShot === 'undefined' || typeof chartShot === 'undefined') return;
    const ranked = this._getTop(10);
    if (ranked.length === 0) {
      if (typeof toast !== 'undefined') toast.error('No data to share yet');
      return;
    }
    const opener = document.getElementById('versus-share-btn') || document.getElementById('board-share');
    const MODE_KEY = 'holdex.versusShareMode';
    // Top 10 only once there are more than three to show
    const canTen = ranked.length > 3;
    let n = 3;
    try { if (canTen && localStorage.getItem(MODE_KEY) === '10') n = 10; } catch { /* private mode */ }
    let canFiles = false;
    try {
      canFiles = !!(navigator.canShare && typeof File !== 'undefined' &&
        navigator.canShare({ files: [new File([''], 'v.png', { type: 'image/png' })] }));
    } catch { canFiles = false; }
    const SHARE_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>';

    const overlay = document.createElement('div');
    overlay.className = 'kotp-share-overlay';
    overlay.innerHTML = `
      <div class="kotp-share-panel vs-share-panel" role="dialog" aria-modal="true" aria-labelledby="vs-share-title">
        <div class="kotp-share-head">
          <h2 id="vs-share-title">Share the top performers vs SOL</h2>
          <button type="button" class="kotp-share-close" aria-label="Close">&times;</button>
        </div>
        ${canTen ? `
        <div class="kotp-share-toggle" role="group" aria-label="How many tokens the image shows">
          <button type="button" data-n="3">Top 3</button>
          <button type="button" data-n="10">Top ${Math.min(10, ranked.length)}</button>
        </div>` : ''}
        <div class="kotp-share-preview" aria-live="polite"><span class="kotp-share-loading">Drawing the image…</span></div>
        <div class="kotp-share-actions">
          <button type="button" class="kotp-share-action primary" data-act="copy">${chartShot.ICONS.copy}<span>Copy image</span></button>
          <button type="button" class="kotp-share-action" data-act="download">${chartShot.ICONS.download}<span>Download</span></button>
          ${canFiles ? `<button type="button" class="kotp-share-action" data-act="native">${SHARE_ICON}<span>Share…</span></button>` : ''}
        </div>
      </div>`;
    document.body.appendChild(overlay);
    document.body.classList.add('kotp-share-open');

    const preview = overlay.querySelector('.kotp-share-preview');
    const who = { name: 'vs SOL' };
    let canvas = null;
    let drawing = null;
    let seq = 0;

    const draw = () => {
      const mine = ++seq;
      overlay.querySelectorAll('[data-n]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.n) === n)));
      drawing = versusShot.render(ranked, this.benchmarks, n).then(c => {
        if (mine !== seq) return c;
        canvas = c;
        c.className = 'kotp-share-canvas';
        c.setAttribute('role', 'img');
        c.setAttribute('aria-label', `Top ${Math.min(n, ranked.length)} tokens against SOL over 24 hours`);
        preview.innerHTML = '';
        preview.appendChild(c);
        return c;
      });
      return drawing;
    };
    // The blob for the image on screen (the drawing in flight when the toggle just moved)
    const make = () => drawing.then(c => versusShot.toBlob(c || canvas));
    const kind = () => `top${n}`;

    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const close = () => {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      document.body.classList.remove('kotp-share-open');
      if (opener) opener.focus();
    };

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) return close();
      const t = e.target.closest('button');
      if (!t) return;
      if (t.classList.contains('kotp-share-close')) return close();
      if (t.dataset.n && Number(t.dataset.n) !== n) {
        n = Number(t.dataset.n);
        try { localStorage.setItem(MODE_KEY, String(n)); } catch { /* private mode */ }
        draw().catch(fail);
        return;
      }
      const what = 'vs SOL image';
      if (t.dataset.act === 'copy') chartShot.copy(make, kind(), { what, token: who });
      else if (t.dataset.act === 'download') chartShot.download(make, kind(), { what, token: who });
      else if (t.dataset.act === 'native') {
        make().then(blob => {
          const file = new File([blob], chartShot.filename(kind(), who), { type: 'image/png' });
          return navigator.share({ files: [file], title: `HolDEX: Top ${n} vs SOL`, url: 'https://holdex.live' });
        }).catch(err => {
          if (err && err.name === 'AbortError') return;
          console.warn('[versusPage] share failed:', err && err.message);
          if (typeof toast !== 'undefined') toast.error('Could not share the image');
        });
      }
    });
    document.addEventListener('keydown', onKey);

    function fail(err) {
      console.warn('[versusPage] share image failed:', err);
      preview.innerHTML = '<span class="kotp-share-loading">Could not draw the image</span>';
    }
    draw().catch(fail);
    const first = overlay.querySelector(`[data-n="${n}"]`) || overlay.querySelector('[data-act="copy"]');
    if (first) first.focus();
  },
};

