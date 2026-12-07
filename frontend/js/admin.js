/* HolDEX Admin Panel */

const admin = {
  token: null,
  activeTab: 'dashboard',
  _boundTabs: false,

  init() {
    this.bindLogin();
    this.bindTabs();
    this.bindCuratedActions();
    this.bindAnnouncementActions();
    this.bindFilterActions();
    this.bindMaintenanceActions();
    this.bindWhitelistActions();
    this.bindApiKeyActions();
    this.bindCreditsActions();
    this.bindNewPairsActions();
    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) logoutBtn.addEventListener('click', () => this.logout());

    // Restore token from sessionStorage (survives page refresh within the same tab)
    this.token = sessionStorage.getItem('admin_token') || null;

    // Always verify with the server — the httpOnly cookie may still be valid even
    // if sessionStorage was cleared (e.g., the tab was closed and reopened).
    // verifySession() calls /api/admin/stats with credentials:'include' so the cookie
    // is sent automatically. On 401, request() calls showLogin() transparently.
    this.verifySession();
  },

  // ── Auth ──────────────────────────────────────

  bindLogin() {
    const btn = document.getElementById('login-btn');
    const input = document.getElementById('login-password');
    btn.addEventListener('click', () => this.login());
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.login(); });
  },

  async login() {
    const input = document.getElementById('login-password');
    const errEl = document.getElementById('login-error');
    const btn = document.getElementById('login-btn');
    const password = input.value.trim();
    if (!password) return;

    errEl.style.display = 'none';
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    try {
      const url = config.api.baseUrl + '/api/admin/login';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
        credentials: 'include',
        cache: 'no-store'
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data.error || `HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      // Token is delivered via response header (not body) to prevent it appearing in logs
      const token = res.headers.get('X-Admin-Token');
      this.token = token || data.token || null;
      sessionStorage.setItem('admin_token', this.token);
      input.value = '';
      this.showPanel();
      // Reload the tab that is still showing (a session can expire mid-tab and
      // leave its "Session expired" error row on screen), not just the dashboard
      this.loadTab(this.activeTab || 'dashboard');
    } catch (err) {
      errEl.textContent = err.message || 'Login failed';
      errEl.style.display = 'block';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In';
    }
  },

  async logout() {
    try { await this.request('/api/admin/logout', { method: 'POST' }); } catch (_) {}
    this.token = null;
    sessionStorage.removeItem('admin_token');
    this.showLogin();
  },

  async verifySession() {
    try {
      const stats = await this.request('/api/admin/stats');
      this.showPanel();
      this.activeTab = 'dashboard';
      // Populate stats directly from the verification call — avoids a second round-trip
      this._applyStats(stats);
      this.loadKingOfPill();
    } catch (err) {
      // request() already dropped the token and showed the login form on 401.
      // Any other failure (API cold start, 5xx, 429, network) says nothing about
      // the session, so keep the token: throwing it away would force a re-login
      // that spends one of the 5 hourly login attempts.
      if (err && err.status === 401) return;
      if (!this.token) { this.showLogin(); return; }
      this.showPanel();
      this.activeTab = 'dashboard';
      if (typeof toast !== 'undefined') toast.error(`Could not reach the API (${err?.message || 'network error'}). Reload to retry.`);
    }
  },

  // Populate dashboard stat cards from a stats response object
  _applyStats(s) {
    if (!s) return;
    this.setText('stat-tokens', s.tokens);
    this.setText('stat-watchlist', s.watchlistEntries);
    this.setText('stat-votes', s.votes);
    this.setText('stat-pending', s.submissions?.pending);
    this.setText('stat-approved', s.submissions?.approved);
    this.setText('stat-bugs', s.bugReports);
    this.setText('stat-recent-subs', s.recentSubmissions);
    this.setText('stat-recent-votes', s.recentVotes);
  },

  showLogin() {
    document.getElementById('login-section').style.display = 'flex';
    document.getElementById('admin-panel').style.display = 'none';
    setTimeout(() => document.getElementById('login-password').focus(), 100);
  },

  showPanel() {
    document.getElementById('login-section').style.display = 'none';
    document.getElementById('admin-panel').style.display = 'block';
  },

  // ── Request helper ────────────────────────────

  async request(endpoint, opts = {}) {
    const url = config.api.baseUrl + endpoint;
    const headers = { 'Content-Type': 'application/json' };
    // Send token as header (works over HTTP); cookie is also sent via credentials:'include' (HTTPS)
    if (!opts.noAuth && this.token) {
      headers['X-Admin-Session'] = this.token;
    }
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers,
      body: opts.body || undefined,
      credentials: 'include',
      cache: 'no-store'
    });
    const data = await res.json().catch(() => ({}));
    // opts.acceptStatuses: non-2xx statuses whose body is still the answer
    // (e.g. /health/detailed sends its full report with 503 when degraded)
    if (!res.ok && !(opts.acceptStatuses || []).includes(res.status)) {
      if (res.status === 401 && !opts.noAuth) {
        this.token = null;
        sessionStorage.removeItem('admin_token');
        this.showLogin();
      }
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  },

  // ── Tabs ──────────────────────────────────────

  bindTabs() {
    document.querySelectorAll('.admin-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        const name = tab.dataset.tab;
        if (name === this.activeTab) return;
        document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
        const panel = document.getElementById(`tab-${name}`);
        if (panel) panel.classList.add('active');
        this.activeTab = name;
        this.loadTab(name);
      });
    });
  },

  loadTab(name) {
    switch (name) {
      case 'dashboard': this.loadStats(); this.loadKingOfPill(); break;
      case 'curated': this.loadCurated(); break;
      case 'announcements': this.loadAnnouncements(); break;
      case 'bugs': this.loadBugReports(); break;
      case 'submissions': this.loadSubmissions(); break;
      case 'whitelist': this.loadWhitelist(); break;
      case 'api-keys': this.loadApiKeys(); break;
      case 'credits': this.loadCredits(); break;
      case 'newpairs': this.loadNewPairs(); break;
      case 'health': this.loadHealth(); break;
    }
  },

  // ── One-time action bindings ──────────────────
  // These are bound once at init, not re-bound on every tab load

  bindCuratedActions() {
    const addBtn = document.getElementById('curated-add-btn');
    const refreshBtn = document.getElementById('curated-refresh-btn');
    const backfillAthBtn = document.getElementById('curated-backfill-ath-btn');
    const mintInput = document.getElementById('curated-mint-input');
    if (addBtn) addBtn.addEventListener('click', () => this.addCuratedToken());
    if (refreshBtn) refreshBtn.addEventListener('click', () => this.refreshAllCurated());
    if (backfillAthBtn) backfillAthBtn.addEventListener('click', () => this.backfillHistoricalAth());
    if (mintInput) mintInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.addCuratedToken();
    });
  },

  bindAnnouncementActions() {
    const btn = document.getElementById('ann-create-btn');
    if (btn) btn.addEventListener('click', () => this.createAnnouncement());
  },

  bindFilterActions() {
    const bugsFilter = document.getElementById('bugs-status-filter');
    const subsFilter = document.getElementById('subs-status-filter');
    if (bugsFilter) bugsFilter.addEventListener('change', () => this.loadBugReports());
    if (subsFilter) subsFilter.addEventListener('change', () => this.loadSubmissions());
  },

  bindMaintenanceActions() {
    const flushBtn = document.getElementById('admin-flush-wallets');
    const refreshBtn = document.getElementById('admin-refresh-holders');
    const backfillBtn = document.getElementById('admin-backfill-holder-history');
    const geckoBackfillBtn = document.getElementById('admin-backfill-holder-gecko');
    const benchmarksBtn = document.getElementById('admin-refresh-benchmarks');
    const marketCapsBtn = document.getElementById('admin-refresh-market-caps');
    const wipeBtn = document.getElementById('admin-wipe-token');
    if (flushBtn) flushBtn.addEventListener('click', () => this.flushFailedWallets());
    if (refreshBtn) refreshBtn.addEventListener('click', () => this.refreshHolderCounts());
    if (backfillBtn) backfillBtn.addEventListener('click', () => this.backfillHolderHistory());
    if (geckoBackfillBtn) geckoBackfillBtn.addEventListener('click', () => this.backfillHolderGecko());
    if (benchmarksBtn) benchmarksBtn.addEventListener('click', () => this.refreshBenchmarks());
    if (marketCapsBtn) marketCapsBtn.addEventListener('click', () => this.refreshMarketCaps());
    const kotpSetBtn   = document.getElementById('admin-kotp-set');
    const kotpClearBtn = document.getElementById('admin-kotp-clear');
    if (kotpSetBtn)   kotpSetBtn.addEventListener('click', () => this.setKingOfPill());
    if (kotpClearBtn) kotpClearBtn.addEventListener('click', () => this.clearKingOfPill());
    const kotpRunBtn   = document.getElementById('admin-kotp-run');
    if (kotpRunBtn)   kotpRunBtn.addEventListener('click', () => this.runKingOfPill());
    if (wipeBtn) wipeBtn.addEventListener('click', () => this.wipeTokenCache());
  },

  async flushFailedWallets() {
    const btn = document.getElementById('admin-flush-wallets');
    const status = document.getElementById('admin-flush-status');
    btn.disabled = true;
    btn.textContent = 'Flushing...';
    status.textContent = '';

    try {
      const data = await this.request('/api/admin/flush-failed-wallets', { method: 'POST' });
      status.textContent = `Done: ${data.flushed} failed entries cleared (${data.scanned} scanned). Next conviction refresh will re-attempt.`;
      status.style.color = 'var(--green)';
      if (typeof toast !== 'undefined') toast.success(`Flushed ${data.flushed} failed wallet caches`);
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
      status.style.color = 'var(--red)';
      if (typeof toast !== 'undefined') toast.error(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Flush Failed Wallet Caches';
    }
  },

  async refreshHolderCounts() {
    const btn = document.getElementById('admin-refresh-holders');
    const status = document.getElementById('admin-flush-status');
    btn.disabled = true;
    btn.textContent = 'Refreshing...';
    status.textContent = '';

    try {
      const data = await this.request('/api/admin/refresh-holder-counts', { method: 'POST' });
      status.textContent = `Done: ${data.updated} updated, ${data.failed} failed out of ${data.total} tokens.`;
      status.style.color = 'var(--green)';
      if (typeof toast !== 'undefined') toast.success(`Refreshed ${data.updated} holder counts`);
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
      status.style.color = 'var(--red)';
      if (typeof toast !== 'undefined') toast.error(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Refresh All Holder Counts';
    }
  },

  async backfillHolderHistory() {
    const btn = document.getElementById('admin-backfill-holder-history');
    const status = document.getElementById('admin-flush-status');
    btn.disabled = true;
    btn.textContent = 'Snapshotting...';
    status.textContent = '';

    try {
      const data = await this.request('/api/admin/backfill-holder-counts', { method: 'POST' });
      status.textContent = `Queued ${data.recorded} holder snapshots (${data.skipped} already running) of ${data.total} tokens. Holder counts update as each one finishes, usually within a few minutes.`;
      status.style.color = 'var(--green)';
      if (typeof toast !== 'undefined') toast.success(`Queued ${data.recorded} holder snapshots`);
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
      status.style.color = 'var(--red)';
      if (typeof toast !== 'undefined') toast.error(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Snapshot Holders Now';
    }
  },

  async backfillHolderGecko() {
    const btn = document.getElementById('admin-backfill-holder-gecko');
    const status = document.getElementById('admin-flush-status');
    btn.disabled = true;
    btn.textContent = 'Backfilling… (may take ~1 min)';
    status.textContent = '';

    try {
      const data = await this.request('/api/admin/backfill-holder-history', { method: 'POST' });
      const tokenCount = data.tokens?.length ?? '?';
      status.textContent = `Done: ${data.inserted} rows inserted, ${data.failed} failed across ${tokenCount} tokens.`;
      status.style.color = 'var(--green)';
      if (typeof toast !== 'undefined') toast.success(`Holder history backfilled: ${data.inserted} rows`);
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
      status.style.color = 'var(--red)';
      if (typeof toast !== 'undefined') toast.error(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Backfill 40D History (CoinGecko)';
    }
  },

  async loadKingOfPill() {
    const el = document.getElementById('kotp-current');
    if (!el) return;
    try {
      const data = await this.request('/api/admin/king-of-pill');
      const label = (t, mint) => {
        const name = this.esc(t ? (t.name || t.symbol || mint) : mint);
        const sym  = t?.symbol ? ` ($${this.esc(t.symbol)})` : '';
        return `<strong>${name}${sym}</strong> — <code style="font-size:0.75rem;color:var(--text-dim)">${this.esc(mint)}</code>`;
      };
      if (!data.mint) {
        el.textContent = data.auto ? 'No override — the banner shows the automatic King.' : 'No override and no automatic King yet — widget is hidden.';
      } else {
        el.innerHTML = `Override: ${label(data.token, data.mint)}`;
        const input = document.getElementById('kotp-mint-input');
        if (input && !input.value) input.value = data.mint;
      }
      const autoEl = document.getElementById('kotp-auto');
      if (autoEl) {
        if (!data.auto) {
          autoEl.textContent = 'Automatic King: none yet (the daily job has not run, or no curated token is eligible).';
        } else {
          const a = data.auto;
          const score = a.score != null ? Number(a.score).toFixed(1) : '?';
          const next = (a.contenders || []).map(c => `${this.esc(c.symbol ? '$' + c.symbol : (c.name || '?'))} ${c.score != null ? Number(c.score).toFixed(1) : ''}`).join(', ');
          const history = (data.reigns || []).slice(0, 6).map(r =>
            `${this.esc(r.symbol ? '$' + r.symbol : (r.name || r.mintAddress.slice(0, 6)))} ${this.esc(r.crownedOn)}${r.endedOn ? '→' + this.esc(r.endedOn) : ' (now)'}`).join(' · ');
          autoEl.innerHTML = `Automatic King: ${label(a, a.mint)}<br>` +
            `Score ${score} (scored ${this.esc(a.scoreDate || '?')}), day ${a.reignDay} of its reign since ${this.esc(a.crownedOn)}.` +
            (next ? `<br>Next in line: ${next}` : '') +
            (history ? `<br><span style="color:var(--text-dim)">Reigns: ${history}</span>` : '');
        }
      }
    } catch {
      el.textContent = 'Could not load current setting.';
    }
  },

  async setKingOfPill() {
    const btn    = document.getElementById('admin-kotp-set');
    const input  = document.getElementById('kotp-mint-input');
    const status = document.getElementById('admin-kotp-status');
    const mint   = input?.value.trim();

    if (!mint || mint.length < 32 || mint.length > 44) {
      status.textContent = 'Please enter a valid mint address.';
      status.style.color = 'var(--red)';
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Saving…';
    status.textContent = '';

    try {
      const data = await this.request('/api/admin/king-of-pill', { method: 'POST', body: JSON.stringify({ mint }) });
      const name = data.token?.name || data.token?.symbol || mint;
      status.textContent = `Set! ${name} is now King of the Pill.`;
      status.style.color = 'var(--green)';
      if (typeof toast !== 'undefined') toast.success(`${name} crowned King of the Pill 💊`);
      this.loadKingOfPill();
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
      status.style.color = 'var(--red)';
      if (typeof toast !== 'undefined') toast.error(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Set King';
    }
  },

  async runKingOfPill() {
    const btn    = document.getElementById('admin-kotp-run');
    const status = document.getElementById('admin-kotp-status');
    btn.disabled = true;
    btn.textContent = 'Scoring…';
    status.textContent = '';
    try {
      const data = await this.request('/api/admin/king-of-pill/run', { method: 'POST', body: JSON.stringify({}) });
      const skipped = Object.entries(data.skipped || {}).map(([k, v]) => `${v} ${k.replace(/_/g, ' ')}`).join(', ');
      status.textContent = `Scored ${data.scored} tokens for ${data.date}${skipped ? ` (${skipped})` : ''}. ` +
        (data.king ? (data.changed ? 'New King crowned.' : `King unchanged (${String(data.reason).replace(/_/g, ' ')}).`) : 'No eligible token to crown.');
      status.style.color = 'var(--green)';
      this.loadKingOfPill();
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
      status.style.color = 'var(--red)';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Score & Crown Now';
    }
  },

  async clearKingOfPill() {
    const btn    = document.getElementById('admin-kotp-clear');
    const status = document.getElementById('admin-kotp-status');

    btn.disabled = true;
    btn.textContent = 'Clearing…';
    status.textContent = '';

    try {
      await this.request('/api/admin/king-of-pill', { method: 'POST', body: JSON.stringify({ mint: null }) });
      status.textContent = 'Override cleared — the banner shows the automatic King.';
      status.style.color = 'var(--text-muted)';
      const input = document.getElementById('kotp-mint-input');
      if (input) input.value = '';
      if (typeof toast !== 'undefined') toast.success('King of the Pill cleared');
      this.loadKingOfPill();
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
      status.style.color = 'var(--red)';
      if (typeof toast !== 'undefined') toast.error(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Clear';
    }
  },

  async refreshBenchmarks() {
    const btn = document.getElementById('admin-refresh-benchmarks');
    const status = document.getElementById('admin-flush-status');
    btn.disabled = true;
    btn.textContent = 'Refreshing...';
    status.textContent = '';

    try {
      const data = await this.request('/api/admin/refresh-benchmarks', { method: 'POST' });
      const sol = data.data?.sol;
      const btc = data.data?.btc;
      const solStr = sol?.price != null ? `$${sol.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '--';
      const btcStr = btc?.price != null ? `$${btc.price.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}` : '--';
      if (data.stale) {
        // CoinGecko failed: the server answered with its last-good copy and
        // refreshed nothing, so say so instead of reporting success
        const at = data.data?.updatedAt ? new Date(data.data.updatedAt).toLocaleString() : 'unknown time';
        status.textContent = `CoinGecko unavailable — prices NOT refreshed. Last known (${at}): SOL ${solStr}, BTC ${btcStr}`;
        status.style.color = 'var(--yellow)';
        if (typeof toast !== 'undefined') toast.warning('CoinGecko unavailable — showing last known SOL/BTC prices');
      } else {
        status.textContent = `SOL/BTC prices refreshed — SOL: ${solStr}, BTC: ${btcStr}`;
        status.style.color = 'var(--green)';
        if (typeof toast !== 'undefined') toast.success(`Benchmarks refreshed — SOL: ${solStr}  BTC: ${btcStr}`);
      }
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
      status.style.color = 'var(--red)';
      if (typeof toast !== 'undefined') toast.error(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Refresh SOL/BTC Prices';
    }
  },

  async refreshMarketCaps() {
    const btn = document.getElementById('admin-refresh-market-caps');
    const statusRow = document.getElementById('admin-market-caps-status-row');
    const statusEl  = document.getElementById('admin-market-caps-status');

    const setStatus = (html, color = 'var(--text-muted)') => {
      if (!statusEl) return;
      statusEl.innerHTML = html;
      statusEl.style.color = color;
      if (statusRow) statusRow.style.display = 'block';
    };

    btn.disabled = true;
    btn.textContent = 'Refreshing...';

    // Live elapsed-time counter
    const startMs = Date.now();
    setStatus('Fetching price data from GeckoTerminal...');
    const timer = setInterval(() => {
      const secs = Math.floor((Date.now() - startMs) / 1000);
      setStatus(`Fetching price data from GeckoTerminal... <span style="opacity:0.55">(${secs}s)</span>`);
    }, 1000);

    try {
      const data = await this.request('/api/admin/refresh-market-caps', { method: 'POST' });
      clearInterval(timer);

      const elapsed = ((Date.now() - startMs) / 1000).toFixed(1);
      const parts = [
        `<span style="color:var(--green)">&#10003; ${data.updated} updated</span>`,
        data.skipped  > 0 ? `<span style="color:var(--text-muted)">${data.skipped} not on GeckoTerminal</span>` : null,
        data.athUpdated > 0 ? `<span style="color:var(--text-muted)">${data.athUpdated} ATH records</span>` : null,
        data.errors?.length > 0 ? `<span style="color:var(--red)">${data.errors.length} error(s)</span>` : null,
        `<span style="opacity:0.45">${elapsed}s</span>`,
      ].filter(Boolean).join(' &nbsp;·&nbsp; ');

      setStatus(`${parts}`, 'inherit');

      if (data.errors?.length) {
        const errLines = data.errors.map(e => this.esc(e)).join('<br>');
        setStatus(`${parts}<br><span style="color:var(--red);font-size:0.72rem">${errLines}</span>`, 'inherit');
      }

      const summary = `Market caps: ${data.updated}/${data.total} updated`;
      if (typeof toast !== 'undefined') toast.success(summary);
    } catch (err) {
      clearInterval(timer);
      const elapsed = ((Date.now() - startMs) / 1000).toFixed(1);
      setStatus(`<span style="color:var(--red)">&#10007; ${this.esc(err.message)}</span> <span style="opacity:0.45">(${elapsed}s)</span>`, 'inherit');
      if (typeof toast !== 'undefined') toast.error(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Refresh All Market Caps';
    }
  },

  async wipeTokenCache() {
    const btn = document.getElementById('admin-wipe-token');
    const input = document.getElementById('wipe-mint-input');
    const status = document.getElementById('admin-wipe-status');
    const mint = input.value.trim();

    if (!mint || mint.length < 32 || mint.length > 44) {
      status.textContent = 'Please enter a valid mint address (32-44 characters).';
      status.style.color = 'var(--red)';
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Wiping...';
    status.textContent = '';

    try {
      const data = await this.request('/api/admin/wipe-token-cache', {
        method: 'POST',
        body: JSON.stringify({ mint })
      });
      status.textContent = `Done: ${data.deleted} cache entries wiped for ${data.mint.slice(0, 8)}...`;
      status.style.color = 'var(--green)';
      input.value = '';
      if (typeof toast !== 'undefined') toast.success(`Wiped ${data.deleted} cache entries for token`);
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
      status.style.color = 'var(--red)';
      if (typeof toast !== 'undefined') toast.error(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Wipe Cache';
    }
  },

  // ── Dashboard ─────────────────────────────────

  async loadStats() {
    try {
      const s = await this.request('/api/admin/stats');
      this._applyStats(s);
    } catch (err) {
      console.error('Stats load error:', err.message);
    }
  },

  // ── Curated Tokens ────────────────────────────

  async loadCurated() {
    const tbody = document.getElementById('curated-table-body');
    tbody.innerHTML = '<tr><td colspan="9" class="empty-msg">Loading...</td></tr>';
    try {
      const data = await this.request('/api/admin/curated');
      const tokens = data.tokens || [];
      if (tokens.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="empty-msg">No curated tokens yet. Add one above.</td></tr>';
        return;
      }
      tbody.innerHTML = tokens.map(t => {
        const mint = this.esc(t.mintAddress || '');
        const name = this.esc(t.name || t.symbol || '');
        const displayName = name || `${mint.slice(0, 6)}...${mint.slice(-4)}`;
        const socials = t.socials || {};
        const socialLinks = Object.entries(socials).filter(([, v]) => v).map(([k]) => k).join(', ') || '--';
        const added = t.addedAt ? new Date(t.addedAt).toLocaleDateString() : '--';
        const mcapDisplay = t.mcapAtAdded != null
          ? `$${Number(t.mcapAtAdded).toLocaleString(undefined, { maximumFractionDigits: 0 })}`
          : '<span style="color:var(--text-dim)">--</span>';
        const athDisplay = t.mcapAth != null
          ? `$${Number(t.mcapAth).toLocaleString(undefined, { maximumFractionDigits: 0 })}`
          : '<span style="color:var(--text-dim)">--</span>';
        const isEmerging = !!t.emergingCult;
        const isTech = !!t.techCoin;
        return `<tr>
          <td title="${name}">${displayName}</td>
          <td class="mono truncate" title="${mint}">${mint.slice(0, 6)}...${mint.slice(-4)}</td>
          <td>${socialLinks}</td>
          <td>${added}</td>
          <td class="curated-mcap-cell" data-mint="${mint}">
            <span class="curated-mcap-display">${mcapDisplay}</span>
            <button class="action-btn" data-set-mcap-mint="${mint}" style="margin-left:0.4rem;font-size:0.7rem;padding:2px 6px;" title="Set listing MCap">Edit</button>
          </td>
          <td class="curated-ath-cell" data-mint="${mint}">
            <span class="curated-ath-display">${athDisplay}</span>
            <button class="action-btn" data-set-ath-mint="${mint}" style="margin-left:0.4rem;font-size:0.7rem;padding:2px 6px;" title="Set ATH MCap">Edit</button>
          </td>
          <td>
            <button class="action-btn ${isEmerging ? 'success' : ''}" data-toggle-emerging="${mint}" data-emerging="${isEmerging}" title="Toggle Emerging Cult label">
              🔨 ${isEmerging ? 'On' : 'Off'}
            </button>
          </td>
          <td>
            <button class="action-btn ${isTech ? 'success' : ''}" data-toggle-tech="${mint}" data-tech="${isTech}" title="Toggle Tech Coin label">
              🤖 ${isTech ? 'On' : 'Off'}
            </button>
          </td>
          <td><button class="action-btn danger" data-remove-mint="${mint}">Remove</button></td>
        </tr>`;
      }).join('');

      // Bind remove buttons
      tbody.querySelectorAll('[data-remove-mint]').forEach(btn => {
        btn.addEventListener('click', () => this.removeCurated(btn.dataset.removeMint));
      });

      // Bind MCap edit buttons
      tbody.querySelectorAll('[data-set-mcap-mint]').forEach(btn => {
        btn.addEventListener('click', () => this.promptSetMcapAtAdded(btn.dataset.setMcapMint, btn));
      });

      // Bind ATH edit buttons
      tbody.querySelectorAll('[data-set-ath-mint]').forEach(btn => {
        btn.addEventListener('click', () => this.promptSetAth(btn.dataset.setAthMint, btn));
      });

      // Bind Emerging Cult toggle buttons
      tbody.querySelectorAll('[data-toggle-emerging]').forEach(btn => {
        btn.addEventListener('click', () => this.toggleEmergingCult(btn.dataset.toggleEmerging, btn.dataset.emerging === 'true', btn));
      });

      // Bind Tech Coin toggle buttons
      tbody.querySelectorAll('[data-toggle-tech]').forEach(btn => {
        btn.addEventListener('click', () => this.toggleTechCoin(btn.dataset.toggleTech, btn.dataset.tech === 'true', btn));
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-msg">Error: ${this.esc(err.message)}</td></tr>`;
    }
  },

  async promptSetMcapAtAdded(mint, triggerBtn) {
    const input = prompt('Enter the market cap at time of listing (e.g. 150000 for $150k):');
    if (input === null) return; // cancelled
    const val = parseFloat(input.replace(/[^0-9.]/g, ''));
    if (isNaN(val) || val < 0) {
      if (typeof toast !== 'undefined') toast.error('Invalid value — enter a number like 150000');
      return;
    }
    triggerBtn.disabled = true;
    try {
      await this.request(`/api/admin/curated/${encodeURIComponent(mint)}/mcap`, {
        method: 'PATCH',
        body: JSON.stringify({ mcapAtAdded: val })
      });
      if (typeof toast !== 'undefined') toast.success('Listing MCap updated');
      // Update the display cell without a full reload
      const cell = triggerBtn.closest('.curated-mcap-cell');
      if (cell) {
        const display = cell.querySelector('.curated-mcap-display');
        if (display) display.textContent = `$${val.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
      }
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message || 'Failed to update');
    } finally {
      triggerBtn.disabled = false;
    }
  },

  async promptSetAth(mint, triggerBtn) {
    const input = prompt('Enter the ATH market cap since listing (e.g. 5000000 for $5M):\n\nThis overrides the stored ATH. Future automatic updates will only increase it from here.');
    if (input === null) return; // cancelled
    const val = parseFloat(input.replace(/[^0-9.]/g, ''));
    if (isNaN(val) || val < 0) {
      if (typeof toast !== 'undefined') toast.error('Invalid value — enter a number like 5000000');
      return;
    }
    triggerBtn.disabled = true;
    try {
      await this.request(`/api/admin/curated/${encodeURIComponent(mint)}/ath`, {
        method: 'PATCH',
        body: JSON.stringify({ mcapAth: val })
      });
      if (typeof toast !== 'undefined') toast.success('ATH MCap updated');
      // Update the display cell without a full reload
      const cell = triggerBtn.closest('.curated-ath-cell');
      if (cell) {
        const display = cell.querySelector('.curated-ath-display');
        if (display) display.textContent = `$${val.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
      }
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message || 'Failed to update ATH');
    } finally {
      triggerBtn.disabled = false;
    }
  },

  async toggleEmergingCult(mint, currentValue, btn) {
    const newValue = !currentValue;
    btn.disabled = true;
    try {
      await this.request(`/api/admin/curated/${encodeURIComponent(mint)}/emerging-cult`, {
        method: 'PATCH',
        body: JSON.stringify({ emergingCult: newValue })
      });
      btn.dataset.emerging = String(newValue);
      btn.textContent = `🔨 ${newValue ? 'On' : 'Off'}`;
      btn.classList.toggle('success', newValue);
      if (typeof toast !== 'undefined') toast.success(`Emerging Cult label ${newValue ? 'enabled' : 'disabled'}`);
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message || 'Failed to update label');
    } finally {
      btn.disabled = false;
    }
  },

  async toggleTechCoin(mint, currentValue, btn) {
    const newValue = !currentValue;
    btn.disabled = true;
    try {
      await this.request(`/api/admin/curated/${encodeURIComponent(mint)}/tech-coin`, {
        method: 'PATCH',
        body: JSON.stringify({ techCoin: newValue })
      });
      btn.dataset.tech = String(newValue);
      btn.textContent = `🤖 ${newValue ? 'On' : 'Off'}`;
      btn.classList.toggle('success', newValue);
      if (typeof toast !== 'undefined') toast.success(`Tech Coin label ${newValue ? 'enabled' : 'disabled'}`);
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message || 'Failed to update label');
    } finally {
      btn.disabled = false;
    }
  },

  async addCuratedToken() {
    const input = document.getElementById('curated-mint-input');
    const btn = document.getElementById('curated-add-btn');
    const mint = input.value.trim();
    if (!mint) return;

    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
      if (typeof toast !== 'undefined') toast.error('Invalid Solana address format');
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Adding...';
    try {
      const data = await this.request('/api/admin/curated', {
        method: 'POST',
        body: JSON.stringify({ mintAddress: mint })
      });
      input.value = '';
      this.loadCurated();
      if (typeof toast !== 'undefined') {
        if (data && data.alreadyExists) toast.info('Token is already in the curated list');
        else toast.success('Token added to curated list');
      }
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message || 'Failed to add token');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Add Token';
    }
  },

  async refreshAllCurated() {
    const btn = document.getElementById('curated-refresh-btn');
    btn.disabled = true;
    btn.textContent = 'Refreshing...';
    try {
      await this.request('/api/admin/curated/refresh', { method: 'POST' });
      this.loadCurated();
      if (typeof toast !== 'undefined') toast.success('DexScreener data refreshed');
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message || 'Refresh failed');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Refresh All DexScreener';
    }
  },

  async backfillHistoricalAth() {
    const btn = document.getElementById('curated-backfill-ath-btn');
    if (!confirm('This will fetch daily OHLCV data for all curated tokens and update ATH MCap where the historical high exceeds the current stored ATH.\n\nThis may take a few minutes. Continue?')) return;
    btn.disabled = true;
    btn.textContent = 'Backfilling...';
    try {
      const result = await this.request('/api/admin/curated/backfill-ath', { method: 'POST' });
      if (typeof toast !== 'undefined') toast.success(`ATH backfill complete: ${result.updated} updated, ${result.skipped} skipped, ${result.failed} failed`);
      this.loadCurated();
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message || 'Backfill failed');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Backfill Historical ATH';
    }
  },

  async removeCurated(mint) {
    if (!confirm('Remove this token from curated list?')) return;
    try {
      // Optimistic UI: immediately remove the row
      const btn = document.querySelector(`[data-remove-mint="${CSS.escape(mint)}"]`);
      if (btn) {
        const row = btn.closest('tr');
        if (row) row.remove();
      }

      const result = await this.request(`/api/admin/curated/${encodeURIComponent(mint)}`, { method: 'DELETE' });
      if (result.success) {
        if (typeof toast !== 'undefined') toast.success('Token removed');
      } else {
        if (typeof toast !== 'undefined') toast.error('Failed to remove token');
      }
      // Always reload the full list from the server to sync state
      await this.loadCurated();
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message);
      // Reload on error too in case the row was optimistically removed
      await this.loadCurated();
    }
  },

  // ── Announcements ─────────────────────────────

  async loadAnnouncements() {
    const tbody = document.getElementById('ann-table-body');
    tbody.innerHTML = '<tr><td colspan="5" class="empty-msg">Loading...</td></tr>';
    try {
      const data = await this.request('/api/admin/announcements');
      const announcements = data.announcements || [];
      if (announcements.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="empty-msg">No announcements</td></tr>';
        return;
      }
      tbody.innerHTML = announcements.map(a => {
        const typeBadge = { info: 'badge-blue', warning: 'badge-yellow', success: 'badge-green', error: 'badge-red' };
        const isActive = !!(a.is_active ?? a.isActive);
        return `<tr>
          <td>${this.esc(a.title)}</td>
          <td><span class="badge ${typeBadge[a.type] || 'badge-blue'}">${this.esc(a.type)}</span></td>
          <td><span class="badge ${isActive ? 'badge-green' : 'badge-gray'}">${isActive ? 'Active' : 'Inactive'}</span></td>
          <td>${a.created_at ? new Date(a.created_at).toLocaleDateString() : '--'}</td>
          <td class="actions-cell">
            <button class="action-btn" data-toggle-ann="${a.id}" data-active="${isActive}">${isActive ? 'Disable' : 'Enable'}</button>
            <button class="action-btn danger" data-delete-ann="${a.id}">Delete</button>
          </td>
        </tr>`;
      }).join('');

      tbody.querySelectorAll('[data-toggle-ann]').forEach(btn => {
        btn.addEventListener('click', () => this.toggleAnnouncement(
          parseInt(btn.dataset.toggleAnn),
          btn.dataset.active !== 'true'
        ));
      });
      tbody.querySelectorAll('[data-delete-ann]').forEach(btn => {
        btn.addEventListener('click', () => this.deleteAnnouncement(parseInt(btn.dataset.deleteAnn)));
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-msg">Error: ${this.esc(err.message)}</td></tr>`;
    }
  },

  async createAnnouncement() {
    const title = document.getElementById('ann-title').value.trim();
    const message = document.getElementById('ann-message').value.trim();
    const type = document.getElementById('ann-type').value;
    const expiresRaw = document.getElementById('ann-expires').value;
    const expiresAt = expiresRaw ? new Date(expiresRaw).toISOString() : null;
    if (!title || !message) {
      if (typeof toast !== 'undefined') toast.error('Title and message required');
      return;
    }
    try {
      await this.request('/api/admin/announcements', {
        method: 'POST',
        body: JSON.stringify({ title, message, type, expiresAt })
      });
      document.getElementById('ann-title').value = '';
      document.getElementById('ann-message').value = '';
      document.getElementById('ann-expires').value = '';
      this.loadAnnouncements();
      if (typeof toast !== 'undefined') toast.success('Announcement created');
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message);
    }
  },

  async toggleAnnouncement(id, isActive) {
    try {
      await this.request(`/api/admin/announcements/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive })
      });
      this.loadAnnouncements();
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message);
    }
  },

  async deleteAnnouncement(id) {
    if (!confirm('Delete this announcement?')) return;
    try {
      await this.request(`/api/admin/announcements/${id}`, { method: 'DELETE' });
      this.loadAnnouncements();
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message);
    }
  },

  // ── Bug Reports ───────────────────────────────

  async loadBugReports() {
    const tbody = document.getElementById('bugs-table-body');
    const status = document.getElementById('bugs-status-filter').value;
    tbody.innerHTML = '<tr><td colspan="6" class="empty-msg">Loading...</td></tr>';

    try {
      const data = await this.request(`/api/admin/bug-reports?status=${encodeURIComponent(status)}&limit=50`);
      const reports = data.reports || [];
      if (reports.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="empty-msg">No bug reports</td></tr>';
        return;
      }
      const statusBadge = { new: 'badge-red', acknowledged: 'badge-yellow', resolved: 'badge-green', dismissed: 'badge-gray' };
      tbody.innerHTML = reports.map(r => `<tr>
        <td class="mono">${r.id}</td>
        <td>${this.esc(r.category)}</td>
        <td class="truncate" title="${this.esc([r.description, r.page_url && `Page: ${r.page_url}`, r.contact_info && `Contact: ${r.contact_info}`].filter(Boolean).join('\n'))}">${this.esc((r.description || '').slice(0, 60))}</td>
        <td><span class="badge ${statusBadge[r.status] || 'badge-gray'}">${this.esc(r.status)}</span></td>
        <td>${r.created_at ? new Date(r.created_at).toLocaleDateString() : '--'}</td>
        <td class="actions-cell">
          <select class="action-btn" data-bug-status="${r.id}" style="background:var(--bg-tertiary);color:var(--text-secondary);border:1px solid var(--border-color);border-radius:var(--radius-xs);padding:0.2rem 0.4rem;font-size:0.72rem;">
            ${['new', 'acknowledged', 'resolved', 'dismissed'].map(s => `<option value="${s}" ${s === r.status ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
          <button class="action-btn danger" data-delete-bug="${r.id}">Delete</button>
        </td>
      </tr>`).join('');

      tbody.querySelectorAll('[data-bug-status]').forEach(sel => {
        sel.addEventListener('change', () => this.updateBugStatus(parseInt(sel.dataset.bugStatus), sel.value));
      });
      tbody.querySelectorAll('[data-delete-bug]').forEach(btn => {
        btn.addEventListener('click', () => this.deleteBugReport(parseInt(btn.dataset.deleteBug)));
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-msg">Error: ${this.esc(err.message)}</td></tr>`;
    }
  },

  async updateBugStatus(id, status) {
    try {
      await this.request(`/api/admin/bug-reports/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status })
      });
      if (typeof toast !== 'undefined') toast.success('Status updated');
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message);
      this.loadBugReports();
    }
  },

  async deleteBugReport(id) {
    if (!confirm('Delete this bug report?')) return;
    try {
      await this.request(`/api/admin/bug-reports/${id}`, { method: 'DELETE' });
      this.loadBugReports();
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message);
    }
  },

  // ── Submissions ───────────────────────────────

  async loadSubmissions() {
    const tbody = document.getElementById('subs-table-body');
    const status = document.getElementById('subs-status-filter').value;
    tbody.innerHTML = '<tr><td colspan="7" class="empty-msg">Loading...</td></tr>';

    try {
      const data = await this.request(`/api/admin/submissions?status=${encodeURIComponent(status)}&limit=50`);
      const submissions = data.submissions || [];
      if (submissions.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty-msg">No submissions</td></tr>';
        return;
      }
      const statusBadge = { pending: 'badge-yellow', approved: 'badge-green', rejected: 'badge-red' };
      tbody.innerHTML = submissions.map(s => {
        const mint = s.token_mint || s.tokenMint || '';
        const isPending = (s.status === 'pending');
        const url = s.content_url || s.contentUrl || s.content || s.url || '';
        return `<tr>
          <td class="mono">${s.id}</td>
          <td class="mono truncate" title="${this.esc(mint)}">${mint ? mint.slice(0, 6) + '...' + mint.slice(-4) : '--'}</td>
          <td>${this.esc(s.type || s.submission_type || '--')}</td>
          <td class="truncate" title="${this.esc(url)}">${this.esc(url.slice(0, 40))}</td>
          <td><span class="badge ${statusBadge[s.status] || 'badge-gray'}">${this.esc(s.status)}</span></td>
          <td>${s.created_at ? new Date(s.created_at).toLocaleDateString() : '--'}</td>
          <td class="actions-cell">
            ${isPending ? `<button class="action-btn success" data-approve-sub="${s.id}">Approve</button>
            <button class="action-btn danger" data-reject-sub="${s.id}">Reject</button>` : `<button class="action-btn" data-reopen-sub="${s.id}">Reopen</button>`}
          </td>
        </tr>`;
      }).join('');

      tbody.querySelectorAll('[data-approve-sub]').forEach(btn => {
        btn.addEventListener('click', () => this.reviewSubmission(parseInt(btn.dataset.approveSub), 'approved'));
      });
      tbody.querySelectorAll('[data-reject-sub]').forEach(btn => {
        btn.addEventListener('click', () => {
          if (!confirm('Reject this submission?')) return;
          this.reviewSubmission(parseInt(btn.dataset.rejectSub), 'rejected');
        });
      });
      // Approved/rejected rows can be put back to pending to undo a misclick
      tbody.querySelectorAll('[data-reopen-sub]').forEach(btn => {
        btn.addEventListener('click', () => this.reviewSubmission(parseInt(btn.dataset.reopenSub), 'pending'));
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-msg">Error: ${this.esc(err.message)}</td></tr>`;
    }
  },

  async reviewSubmission(id, status) {
    try {
      await this.request(`/api/admin/submissions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status })
      });
      this.loadSubmissions();
      this.loadStats();
      if (typeof toast !== 'undefined') toast.success(status === 'pending' ? 'Submission reopened' : `Submission ${status}`);
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message);
    }
  },

  // ── Utility Whitelist ─────────────────────────

  bindWhitelistActions() {
    const addBtn = document.getElementById('wl-add-btn');
    const walletInput = document.getElementById('wl-wallet-input');
    if (addBtn) addBtn.addEventListener('click', () => this.addWhitelistedWallet());
    if (walletInput) walletInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.addWhitelistedWallet();
    });
  },

  async loadWhitelist() {
    const tbody = document.getElementById('wl-table-body');
    tbody.innerHTML = '<tr><td colspan="4" class="empty-msg">Loading...</td></tr>';
    try {
      const data = await this.request('/api/admin/whitelist');
      const wallets = data.wallets || [];
      if (wallets.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="empty-msg">No whitelisted wallets.</td></tr>';
        return;
      }
      tbody.innerHTML = wallets.map(w => `<tr>
        <td class="mono" title="${this.esc(w.wallet_address)}">${this.esc(w.wallet_address)}</td>
        <td>${this.esc(w.note || '--')}</td>
        <td>${w.added_at ? new Date(w.added_at).toLocaleDateString() : '--'}</td>
        <td><button class="action-btn danger" data-remove-wallet="${this.esc(w.wallet_address)}">Remove</button></td>
      </tr>`).join('');

      tbody.querySelectorAll('[data-remove-wallet]').forEach(btn => {
        btn.addEventListener('click', () => this.removeWhitelistedWallet(btn.dataset.removeWallet));
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-msg">Error: ${this.esc(err.message)}</td></tr>`;
    }
  },

  async addWhitelistedWallet() {
    const walletInput = document.getElementById('wl-wallet-input');
    const noteInput = document.getElementById('wl-note-input');
    const btn = document.getElementById('wl-add-btn');
    const status = document.getElementById('wl-status');
    const wallet = walletInput.value.trim();
    const note = noteInput.value.trim();

    if (!wallet || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) {
      status.textContent = 'Invalid Solana wallet address.';
      status.style.color = 'var(--red)';
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Adding...';
    status.textContent = '';
    try {
      await this.request('/api/admin/whitelist', {
        method: 'POST',
        body: JSON.stringify({ wallet, note: note || undefined })
      });
      walletInput.value = '';
      noteInput.value = '';
      status.textContent = 'Wallet added to whitelist.';
      status.style.color = 'var(--green)';
      this.loadWhitelist();
      if (typeof toast !== 'undefined') toast.success('Wallet whitelisted');
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
      status.style.color = 'var(--red)';
      if (typeof toast !== 'undefined') toast.error(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Add Wallet';
    }
  },

  async removeWhitelistedWallet(wallet) {
    if (!confirm(`Remove ${wallet.slice(0, 8)}... from whitelist?`)) return;
    try {
      await this.request(`/api/admin/whitelist/${encodeURIComponent(wallet)}`, { method: 'DELETE' });
      this.loadWhitelist();
      if (typeof toast !== 'undefined') toast.success('Wallet removed from whitelist');
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message);
    }
  },

  // ── API Keys ──────────────────────────────────

  bindApiKeyActions() {
    // API Keys tab is loaded when tab is clicked
  },

  async loadApiKeys() {
    const tbody = document.getElementById('api-keys-table-body');
    tbody.innerHTML = '<tr><td colspan="8" class="empty-msg">Loading...</td></tr>';
    try {
      const result = await this.request('/api/admin/api-keys?limit=100&offset=0');
      const keys = result.keys || [];

      if (keys.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-msg">No API keys registered</td></tr>';
        return;
      }

      tbody.innerHTML = keys.map(key => `
        <tr>
          <td><code style="color: var(--fire-primary); font-size: 0.8rem;">${this.esc(key.key_prefix)}***</code></td>
          <td><code style="font-size: 0.8rem; font-family: var(--font-mono);">${this.esc(key.owner_wallet.slice(0, 8))}...</code></td>
          <td>${key.name ? this.esc(key.name) : '-'}</td>
          <td style="font-size: 0.8rem;">${key.created_at ? new Date(key.created_at).toLocaleDateString() : '-'}</td>
          <td style="font-size: 0.8rem;">${key.last_used_at ? new Date(key.last_used_at).toLocaleString() : 'Never'}</td>
          <td>${key.request_count || 0}</td>
          <td><span class="badge ${key.is_active ? 'badge-green' : 'badge-red'}">${key.is_active ? 'Active' : 'Revoked'}</span></td>
          <td>
            ${key.is_active
              ? `<button class="action-btn danger" data-revoke-key="${key.id}" data-key-owner="${this.esc(key.owner_wallet.slice(0, 8))}...">Revoke</button>`
              : `<button class="action-btn success" data-restore-key="${key.id}">Restore</button>`}
            <button class="action-btn danger" data-delete-key="${key.id}" data-key-owner="${this.esc(key.owner_wallet.slice(0, 8))}...">Delete</button>
          </td>
        </tr>
      `).join('');

      // Bound here rather than through onclick="" attributes, which this site's CSP refuses for
      // want of 'unsafe-inline' in script-src - Revoke, Restore and Delete were inert.
      tbody.querySelectorAll('[data-revoke-key]').forEach(btn => {
        btn.addEventListener('click', () => this.revokeApiKey(btn.dataset.revokeKey, btn.dataset.keyOwner));
      });
      tbody.querySelectorAll('[data-restore-key]').forEach(btn => {
        btn.addEventListener('click', () => this.restoreApiKey(btn.dataset.restoreKey));
      });
      tbody.querySelectorAll('[data-delete-key]').forEach(btn => {
        btn.addEventListener('click', () => this.deleteApiKey(btn.dataset.deleteKey, btn.dataset.keyOwner));
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-msg">Error: ${this.esc(err.message)}</td></tr>`;
    }
  },

  async revokeApiKey(id, wallet) {
    if (!confirm(`Revoke API key for ${wallet}?`)) return;
    try {
      await this.request(`/api/admin/api-keys/${id}/revoke`, { method: 'PATCH' });
      this.loadApiKeys();
      if (typeof toast !== 'undefined') toast.success('API key revoked');
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message);
    }
  },

  async restoreApiKey(id) {
    if (!confirm('Restore this API key?')) return;
    try {
      await this.request(`/api/admin/api-keys/${id}/restore`, { method: 'PATCH' });
      this.loadApiKeys();
      if (typeof toast !== 'undefined') toast.success('API key restored');
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message);
    }
  },

  async deleteApiKey(id, wallet) {
    if (!confirm(`Delete API key for ${wallet}? This action cannot be undone.`)) return;
    try {
      await this.request(`/api/admin/api-keys/${id}`, { method: 'DELETE' });
      this.loadApiKeys();
      if (typeof toast !== 'undefined') toast.success('API key deleted');
    } catch (err) {
      if (typeof toast !== 'undefined') toast.error(err.message);
    }
  },

  // ── New Pairs (Emerging Cults finder) ─────────
  // The ranked preview with every score term, whether or not the public list is on, plus the
  // finder's Helius spend against its daily cap, each detector's health, and the settings.
  // Token names and tickers are creator-written: every one goes through esc().

  NP_TERMS: ['growth', 'steady', 'base', 'breadth', 'retention', 'spread', 'dev', 'activity', 'trend', 'pressure'],
  NP_RISKS: ['wash', 'sybil', 'whale', 'bundle', 'rug'],

  bindNewPairsActions() {
    const refresh = document.getElementById('np-refresh');
    if (refresh) refresh.addEventListener('click', () => this.loadNewPairs());
    const form = document.getElementById('np-settings-form');
    if (form) form.addEventListener('submit', (e) => { e.preventDefault(); this.saveNewPairsSettings(); });
    const body = document.getElementById('np-body');
    if (body) {
      body.addEventListener('click', (e) => {
        const btn = e.target.closest ? e.target.closest('button[data-np]') : null;
        if (!btn) return;
        if (btn.dataset.np === 'hide') this.setNewPairHidden(btn.dataset.mint, btn.dataset.hidden !== 'true');
        else if (btn.dataset.np === 'promote') this.promoteNewPair(btn.dataset.mint, btn.dataset.name);
      });
    }
  },

  npAgo(iso) {
    if (!iso) return 'never';
    const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (!isFinite(min)) return '--';
    if (min < 1) return 'just now';
    if (min < 60) return `${min}m ago`;
    if (min < 48 * 60) return `${Math.floor(min / 60)}h ago`;
    return `${Math.floor(min / 1440)}d ago`;
  },

  async loadNewPairs() {
    const stats = document.getElementById('np-stats');
    if (!this.newPairs) stats.innerHTML = '<div class="empty-msg">Loading New Pairs...</div>';
    try {
      this.newPairs = await this.request('/api/admin/new-pairs');
      this.renderNewPairs(this.newPairs);
    } catch (err) {
      stats.innerHTML = `<div class="empty-msg">Error: ${this.esc(err.message)}</div>`;
    }
  },

  renderNewPairs(d) {
    const card = (label, value, sub, subClass = '') => `<div class="admin-stat-card"><div class="label">${this.esc(label)}</div>` +
      `<div class="value">${value}</div>${sub ? `<div class="sub ${subClass}">${sub}</div>` : ''}</div>`;
    const c = d.counts;
    const cr = d.credits;
    const usedPct = cr.cap > 0 ? Math.round((cr.spentToday / cr.cap) * 100) : (cr.spentToday > 0 ? 100 : 0);
    document.getElementById('np-stats').innerHTML = [
      card('Listed', this.fmtNum(c.active - c.hidden - c.unlisted), `${this.fmtNum(c.hidden)} hidden · ${this.fmtNum(c.rugged)} rugged · ${this.fmtNum(c.unlisted)} unlisted`),
      card('Holders checked', this.fmtNum(c.holdersChecked), `of ${this.fmtNum(c.active)} active`),
      card('Below the floors', this.fmtNum(c.belowFloor), `${this.fmtNum(c.waiting)} waiting for a first look`),
      card('Helius today', this.fmtNum(cr.spentToday), `${usedPct}% of ${this.fmtNum(cr.cap)} · ${this.fmtNum(cr.left)} left`, usedPct >= 100 ? 'err' : usedPct >= 80 ? 'warn' : ''),
      card('Last scored', this.esc(this.npAgo(c.scoredAt)), `market read ${this.esc(this.npAgo(c.marketAt))}`),
    ].join('');

    document.getElementById('np-credits-body').innerHTML = cr.days.length
      ? cr.days.map(day => `<tr><td>${this.esc(day.day)}${day.day === cr.today ? ' (today)' : ''}</td>` +
        `<td class="num">${this.fmtNum(day.sources['newpairs:discover'] || 0)}</td><td class="num">${this.fmtNum(day.sources['newpairs:holders'] || 0)}</td>` +
        `<td class="num">${this.fmtNum(day.total)}</td></tr>`).join('')
      : '<tr><td colspan="4" class="empty-msg">No Helius credits spent in the last 7 days.</td></tr>';

    document.getElementById('np-detectors-body').innerHTML = d.detectors.map(x => {
      const miss = x.missRate == null ? '--' : `${(x.missRate * 100).toFixed(1)}%`;
      return `<tr><td>${this.esc(x.id)}</td><td>${this.esc(this.npAgo(x.lastOkAt))}</td><td>${this.esc(this.npAgo(x.cursorTime))}</td>` +
        `<td>${this.esc(x.lastSource || '--')}</td><td class="num">${this.fmtNum(x.found)}</td><td class="num" title="${this.fmtNum(x.unhandled)} migrations it could not read">${miss}</td>` +
        `<td class="${x.lastError ? 'np-err' : ''}">${this.esc(x.lastError || 'none')}</td></tr>`;
    }).join('');

    const s = d.settings;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    set('np-set-mcap', s.minMcap);
    set('np-set-liq', s.minLiquidity);
    set('np-set-shortlist', s.shortlistSize);
    set('np-set-credits', s.dailyCredits);
    set('np-set-blocked', (s.blockedNames || []).join('\n'));
    const max = document.getElementById('np-set-credits-max');
    if (max) max.textContent = `At most ${this.fmtNum(s.maxDailyCredits)}, set by NEWPAIRS_HELIUS_DAILY_CREDITS.`;

    const f2 = v => (typeof v === 'number' && isFinite(v) ? v.toFixed(2) : '--');
    const money = v => (v == null ? '--' : `$${this.fmtCompact(Number(v))}`);
    document.getElementById('np-count').textContent = `${d.tokens.length} active tokens bonded in the last 14 days, best score first`;
    document.getElementById('np-body').innerHTML = d.tokens.length ? d.tokens.map(t => {
      const marks = [
        t.hidden ? '<span class="np-mark np-mark-warn">hidden</span>' : '',
        t.rugged ? '<span class="np-mark np-mark-err">rugged</span>' : '',
        t.curated ? '<span class="np-mark">curated</span>' : '',
        t.unlistedReason ? `<span class="np-mark np-mark-warn">${this.esc(t.unlistedReason)}</span>` : '',
        t.scoreState === 'holders_pending' ? '<span class="np-mark">holders pending</span>' : t.scoreState === 'holders_stale' ? '<span class="np-mark np-mark-warn">holders stale</span>' : '',
      ].join('');
      const terms = this.NP_TERMS.map(k => `<td class="num">${f2((t.terms || {})[k])}</td>`).join('');
      const risks = this.NP_RISKS.filter(k => (t.riskParts || {})[k] < 1).map(k => `${k} ×${f2(t.riskParts[k])}`).join(', ');
      const name = t.name || t.symbol || t.mint;
      return `<tr class="${t.hidden ? 'np-row-hidden' : ''}">
        <td class="num">${t.rank}</td>
        <td><div class="np-name">${this.esc(t.name || '--')} <span class="credits-dim">${this.esc(t.symbol ? `$${t.symbol}` : '')}</span></div>
          <div class="np-sub"><span title="${this.esc(t.mint)}">${this.esc(t.mint.slice(0, 6))}…${this.esc(t.mint.slice(-4))}</span> · ${this.esc(t.launchpad || '--')} · bonded ${this.esc(this.npAgo(t.graduatedAt))}</div>
          <div class="np-marks">${marks}</div></td>
        <td class="np-actions">
          <button class="btn btn-sm" data-np="hide" data-mint="${this.esc(t.mint)}" data-hidden="${t.hidden ? 'true' : 'false'}">${t.hidden ? 'Show' : 'Hide'}</button>
          ${t.curated ? '' : `<button class="btn btn-sm" data-np="promote" data-mint="${this.esc(t.mint)}" data-name="${this.esc(name)}">Promote</button>`}
        </td>
        <td class="num"><strong>${t.score == null ? '--' : Number(t.score).toFixed(1)}</strong></td>
        <td class="num">${f2(t.quality)}</td><td class="num">${f2(t.confidence)}</td>
        <td class="num" title="${this.esc(risks || 'no risk flags')}">${f2(t.risk)}</td>
        ${terms}
        <td class="num">${money(t.marketCap)}</td><td class="num">${money(t.liquidity)}</td><td class="num">${t.holders == null ? '--' : this.fmtNum(t.holders)}</td>
      </tr>`;
    }).join('') : `<tr><td colspan="${10 + this.NP_TERMS.length}" class="empty-msg">No active New Pairs tokens yet. The worker lists a token once it is above the floors.</td></tr>`;
  },

  async setNewPairHidden(mint, hidden) {
    try {
      await this.request(`/api/admin/new-pairs/${encodeURIComponent(mint)}`, { method: 'PATCH', body: JSON.stringify({ hidden }) });
      toast.success(hidden ? 'Hidden from the public list' : 'Back on the public list');
      await this.loadNewPairs();
    } catch (err) {
      toast.error(`Could not ${hidden ? 'hide' : 'show'} the token: ${err.message}`);
    }
  },

  async promoteNewPair(mint, name) {
    // Promoting starts the curated pipeline for the token (its holder analysis spends Helius
    // credits outside the finder's cap), so it asks first.
    if (!confirm(`Add "${name}" to the curated list? This starts full holder analysis for it.`)) return;
    try {
      const r = await this.request(`/api/admin/new-pairs/${encodeURIComponent(mint)}/promote`, { method: 'POST' });
      toast.success(r.alreadyCurated ? 'Already curated' : 'Added to the curated list');
      await this.loadNewPairs();
    } catch (err) {
      toast.error(`Could not promote the token: ${err.message}`);
    }
  },

  async saveNewPairsSettings() {
    const read = id => Number(document.getElementById(id).value);
    const body = {
      minMcap: read('np-set-mcap'), minLiquidity: read('np-set-liq'),
      shortlistSize: read('np-set-shortlist'), dailyCredits: read('np-set-credits'),
      blockedNames: document.getElementById('np-set-blocked').value.split('\n').map(n => n.trim()).filter(Boolean),
    };
    const status = document.getElementById('np-settings-status');
    try {
      const r = await this.request('/api/admin/new-pairs/settings', { method: 'PUT', body: JSON.stringify(body) });
      const a = r.applied;
      status.textContent = 'Saved. The worker uses the new values from its next run.' +
        (a && (a.blocked || a.released) ? ` ${a.blocked} token${a.blocked === 1 ? '' : 's'} taken off the list by name now${a.released ? `; ${a.released} unblocked, relisted within 10 minutes` : ''}.` : '');
      status.style.color = 'var(--green)';
      toast.success('New Pairs settings saved');
      await this.loadNewPairs();
    } catch (err) {
      // The server's message names the field and its range
      status.textContent = `Not saved: ${err.message}`;
      status.style.color = 'var(--red)';
      toast.error(`Settings not saved: ${err.message}`);
    }
  },

  // ── Helius Credits ────────────────────────────

  bindCreditsActions() {
    const refresh = document.getElementById('credits-refresh');
    const day = document.getElementById('credits-day');
    if (refresh) refresh.addEventListener('click', () => this.loadCredits(true));
    if (day) day.addEventListener('change', () => this.selectCreditsDay(day.value));
  },

  async loadCredits(fresh = false) {
    const stats = document.getElementById('credits-stats');
    if (!this.credits) stats.innerHTML = '<div class="empty-msg">Loading credit data...</div>';
    try {
      this.credits = await this.request(`/api/admin/helius-credits${fresh ? '?fresh=true' : ''}`);
      const u = this.credits;
      if (!this.creditsDay || !u.days.some(d => d.date === this.creditsDay)) this.creditsDay = u.today.date;
      this.renderCreditStats(u);
      this.renderCreditDayOptions(u);
      this.renderCreditCharts(u);
      this.selectCreditsDay(this.creditsDay);
      const p = u.thisProcess || {};
      document.getElementById('credits-note').innerHTML =
        `Counted at every Helius call in the API and worker and summed in Redis; days are UTC. ` +
        `Weights: standard RPC 1 credit, DAS and getProgramAccounts 10, getTransactionsForAddress 10 per 100 transactions returned, ` +
        `legacy Enhanced API (enhanced:*) 100. Retries are counted per attempt. Budget is ${this.fmtNum(u.month.budget)} credits/month ` +
        `(HELIUS_MONTHLY_CREDITS). This API process: ${this.fmtNum(p.credits)} credits in ${this.fmtNum(p.calls)} calls since ` +
        `${this.esc(p.since ? new Date(p.since).toLocaleString() : '--')}. Updated ${this.esc(new Date(u.generatedAt).toLocaleTimeString())}.`;
    } catch (err) {
      stats.innerHTML = `<div class="empty-msg">Error: ${this.esc(err.message)}</div>`;
    }
  },

  renderCreditStats(u) {
    const card = (label, value, sub, subClass = '') => `<div class="admin-stat-card"><div class="label">${this.esc(label)}</div>` +
      `<div class="value">${value}</div>${sub ? `<div class="sub ${subClass}">${sub}</div>` : ''}</div>`;
    const m = u.month;
    const projClass = m.budgetPct == null ? '' : m.budgetPct >= 100 ? 'err' : m.budgetPct >= 80 ? 'warn' : '';
    document.getElementById('credits-stats').innerHTML = [
      card('Today', this.fmtNum(u.today.credits), `${this.fmtNum(u.today.calls)} calls`),
      card('Yesterday', this.fmtNum(u.yesterday?.credits), `${this.fmtNum(u.yesterday?.calls)} calls`),
      card('7-day average', u.avg7d != null ? this.fmtNum(u.avg7d) : '--', 'credits per full day'),
      card('Month to date', this.fmtNum(m.toDate), `${m.toDatePct}% of plan`),
      card('Projected month', m.projected != null ? this.fmtNum(m.projected) : '--',
        m.budgetPct != null ? `${m.budgetPct}% of ${this.fmtCompact(m.budget)}` : 'not enough data yet', projClass),
    ].join('');
  },

  renderCreditDayOptions(u) {
    const sel = document.getElementById('credits-day');
    sel.innerHTML = u.days.slice().reverse()
      .map(d => `<option value="${this.esc(d.date)}"${d.date === this.creditsDay ? ' selected' : ''}>${this.esc(d.date)}${d.date === u.today.date ? ' (today)' : ''}</option>`)
      .join('');
  },

  renderCreditCharts(u) {
    const bars = (items, { label, valueOf, keyOf, clickable }) => {
      const max = Math.max(1, ...items.map(valueOf));
      return items.map(it => {
        const v = valueOf(it);
        const h = v > 0 ? Math.max(2, Math.round((v / max) * 100)) : 2;
        const cls = ['credits-bar', v > 0 ? '' : 'empty', clickable ? 'clickable' : '',
          clickable && keyOf(it) === this.creditsDay ? 'selected' : ''].filter(Boolean).join(' ');
        const tag = clickable ? 'button' : 'div';
        return `<${tag} class="${cls}" ${clickable ? `data-credits-day="${this.esc(keyOf(it))}" type="button"` : ''} ` +
          `title="${this.esc(label(it))}: ${this.fmtNum(v)} credits"><span style="height:${h}%"></span></${tag}>`;
      }).join('');
    };
    const axis = (first, last) => `<div class="credits-axis"><span>${this.esc(first)}</span><span>${this.esc(last)}</span></div>`;

    const daysEl = document.getElementById('credits-days-chart');
    daysEl.innerHTML = bars(u.days, { label: d => d.date, valueOf: d => d.credits, keyOf: d => d.date, clickable: true });
    this.setCreditsAxis(daysEl, axis(u.days[0].date.slice(5), u.days[u.days.length - 1].date.slice(5)));
    daysEl.querySelectorAll('[data-credits-day]').forEach(b =>
      b.addEventListener('click', () => this.selectCreditsDay(b.dataset.creditsDay)));

    const hoursEl = document.getElementById('credits-hours-chart');
    hoursEl.innerHTML = bars(u.hours, { label: h => `${h.hour.replace('T', ' ')}:00 UTC`, valueOf: h => h.credits });
    const h0 = u.hours[0].hour, h1 = u.hours[u.hours.length - 1].hour;
    this.setCreditsAxis(hoursEl, axis(`${h0.slice(5).replace('T', ' ')}:00`, `${h1.slice(5).replace('T', ' ')}:00`));
  },

  // One axis row under a chart, replaced on every render
  setCreditsAxis(chartEl, html) {
    const next = chartEl.nextElementSibling;
    if (next && next.classList.contains('credits-axis')) next.remove();
    chartEl.insertAdjacentHTML('afterend', html);
  },

  selectCreditsDay(date) {
    const u = this.credits;
    if (!u) return;
    const day = u.days.find(d => d.date === date) || u.today;
    this.creditsDay = day.date;
    const sel = document.getElementById('credits-day');
    if (sel) sel.value = day.date;
    document.querySelectorAll('#credits-days-chart [data-credits-day]').forEach(b =>
      b.classList.toggle('selected', b.dataset.creditsDay === day.date));
    const label = `· ${day.date}${day.date === u.today.date ? ' so far' : ''}`;
    document.getElementById('credits-method-day').textContent = label;
    document.getElementById('credits-source-day').textContent = label;

    const share = v => (day.credits > 0 ? `${((v / day.credits) * 100).toFixed(1)}%` : '--');
    const empty = cols => `<tr><td colspan="${cols}" class="empty-msg">No Helius calls recorded for this day</td></tr>`;
    document.getElementById('credits-method-body').innerHTML = day.byMethod.length ? day.byMethod.map(r =>
      `<tr><td class="mono">${this.esc(r.name)}</td><td class="num">${this.fmtNum(r.calls)}</td>` +
      `<td class="num">${this.fmtNum(r.credits)}</td><td class="num">${share(r.credits)}</td>` +
      `<td class="num">${r.calls > 0 ? (r.credits / r.calls).toFixed(r.credits % r.calls ? 1 : 0) : '--'}</td></tr>`
    ).join('') : empty(5);
    document.getElementById('credits-source-body').innerHTML = day.bySource.length ? day.bySource.map(r =>
      `<tr><td class="mono">${this.esc(r.name)}</td><td class="num">${this.fmtNum(r.calls)}</td>` +
      `<td class="num">${this.fmtNum(r.credits)}</td><td class="num">${share(r.credits)}</td></tr>`
    ).join('') : empty(4);
  },

  fmtNum(n) {
    return n == null || Number.isNaN(Number(n)) ? '--' : Number(n).toLocaleString('en-US');
  },

  fmtCompact(n) {
    if (n == null) return '--';
    if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3) return `${+(n / 1e3).toFixed(1)}k`;
    return String(n);
  },

  // ── System Health ─────────────────────────────

  async loadHealth() {
    const grid = document.getElementById('health-grid');
    grid.innerHTML = '<div class="empty-msg">Loading health data...</div>';
    try {
      // A degraded API answers 503 with the full report: show it, since that
      // is exactly when the admin needs to see which check is failing.
      const h = await this.request('/health/detailed', { acceptStatuses: [503] });
      const checks = h.checks || {};

      const card = (title, status, details) => {
        const dot = status === 'ok' ? 'ok' : status === 'warning' || status === 'degraded' ? 'warn' : 'err';
        return `<div class="health-card">
          <h3><span class="health-dot ${dot}"></span>${this.esc(title)}</h3>
          <div class="health-detail">${details}</div>
        </div>`;
      };

      const uptime = h.uptime ? `${Math.floor(h.uptime / 3600)}h ${Math.floor((h.uptime % 3600) / 60)}m` : '--';

      grid.innerHTML = [
        card('Overview', h.status, `Status: <strong>${this.esc(h.status)}</strong><br>Uptime: ${uptime}<br>Version: ${this.esc(h.version || '--')}`),
        card('Database', checks.database?.status, `Healthy: ${checks.database?.healthy}<br>Pool: ${checks.database?.poolSize ?? '--'} open, ${checks.database?.idleConnections ?? '--'} idle<br>Waiting: ${checks.database?.waitingRequests ?? '--'}${checks.database?.error ? `<br>Error: ${this.esc(checks.database.error)}` : ''}`),
        card('Solana RPC', checks.solana_rpc?.status, `Healthy: ${checks.solana_rpc?.healthy}<br>Endpoint: ${checks.solana_rpc?.currentEndpoint || '--'}/${checks.solana_rpc?.totalEndpoints || '--'}<br>Fallback: ${checks.solana_rpc?.usingFallback ? 'Yes' : 'No'}`),
        card('Cache', checks.cache?.status, `Type: ${checks.cache?.type || '--'}<br>Healthy: ${checks.cache?.healthy}`),
        card('Job Queue', checks.job_queue?.status, `Initialized: ${checks.job_queue?.initialized}<br>Worker Active: ${checks.job_queue?.workerActive}<br>Buffer: ${checks.job_queue?.viewBufferSize || 0}`),
        card('Memory', checks.memory?.status, `Heap: ${checks.memory?.heapUsedMB || '--'} / ${checks.memory?.heapTotalMB || '--'} MB<br>RSS: ${checks.memory?.rssMB || '--'} MB`),
        card('Circuit Breakers', checks.circuit_breakers?.status,
          checks.circuit_breakers ? Object.entries(checks.circuit_breakers)
            .filter(([k]) => k !== 'status')
            .map(([k, v]) => `${this.esc(k)}: ${this.esc(v?.state || '--')} (${v?.failures || 0} failures)`)
            .join('<br>') : '--'
        ),
      ].join('');
    } catch (err) {
      grid.innerHTML = `<div class="empty-msg">Error: ${this.esc(err.message)}</div>`;
    }
  },

  // ── Utilities ─────────────────────────────────

  // Escapes quotes as well as &, < and >: the result is also used inside
  // title="..." and data-*="..." attributes, where a bare " would let a token
  // name from on-chain metadata break out and add its own attributes.
  esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val != null ? val : '--';
  }
};

document.addEventListener('DOMContentLoaded', () => admin.init());
