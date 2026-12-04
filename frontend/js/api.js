// API Configuration - uses config.js (must be loaded first)
const API_BASE_URL = (typeof config !== 'undefined' && config.api?.baseUrl)
  ? config.api.baseUrl
  : (window.location.hostname === 'localhost' ? 'http://localhost:3000' : '');

// Frontend Cache - reduces API calls and improves responsiveness
// TTLs are configurable via config.js (config.cache.*)
const apiCache = {
  cache: new Map(),
  accessOrder: new Map(), // LRU via Map insertion order (O(1) delete + re-insert)
  inFlight: new Map(),         // Deduplication for fresh (non-stale) fetches
  bgRefreshing: new Set(),     // Tracks keys with an in-flight background stale refresh
  maxSize: 500,    // Increased from 100 for better cache hit rates

  // Cache TTLs in milliseconds - pulled from config.js with fallback defaults
  // Priority: Community updates (submissions) are primary, price/volume is secondary
  get TTL() {
    const c = (typeof config !== 'undefined' && config.cache) ? config.cache : {};
    return {
      tokenList: c.tokenListTTL || 120000,
      tokenDetail: c.tokenDetailTTL || 300000,
      search: c.searchTTL || 120000,
      pools: c.poolsTTL || 300000,
      submissions: c.submissionsTTL || 30000,
      price: c.priceTTL || 300000
    };
  },

  // Generate cache key
  key(endpoint, params = {}) {
    const paramStr = Object.keys(params).sort()
      .map(k => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`)
      .join('&');
    return `${endpoint}${paramStr ? '?' + paramStr : ''}`;
  },

  // Update access order for LRU — O(1) via Map delete + re-insert
  touchAccessOrder(key) {
    this.accessOrder.delete(key);
    this.accessOrder.set(key, 1);
  },

  // Get cached value if fresh
  get(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;

    const age = Date.now() - entry.timestamp;
    if (age > entry.ttl) {
      this.cache.delete(key);
      this.accessOrder.delete(key);
      return null;
    }

    // Update access order (LRU touch)
    this.touchAccessOrder(key);

    return {
      data: entry.data,
      age: age,
      fresh: age < entry.ttl / 2 // Consider "fresh" if less than half TTL
    };
  },

  // Set cache entry with proper LRU eviction
  set(key, data, ttl) {
    this.cache.set(key, {
      data: data,
      timestamp: Date.now(),
      ttl: ttl
    });

    // Update access order
    this.touchAccessOrder(key);

    // LRU eviction: remove least recently used entries when over limit
    while (this.cache.size > this.maxSize && this.accessOrder.size > 0) {
      const lruKey = this.accessOrder.keys().next().value; // First key = oldest
      this.accessOrder.delete(lruKey);
      this.cache.delete(lruKey);
    }
  },

  // Get or fetch with stale-while-revalidate pattern
  async getOrFetch(key, fetchFn, ttl, allowStale = true) {
    const cached = this.get(key);

    // Return fresh cache immediately
    if (cached && cached.fresh) {
      return cached.data;
    }

    // If stale cache exists and allowStale, return it and refresh in background
    if (cached && allowStale) {
      // Deduplicate background refreshes — skip if one is already running for this key
      if (!this.bgRefreshing.has(key)) {
        this.bgRefreshing.add(key);
        fetchFn().then(data => {
          if (data) this.set(key, data, ttl);
        }).catch(error => {
          if (typeof config !== 'undefined' && config.app?.debug) {
            console.warn(`[Cache] Background refresh failed for ${key}:`, error.message);
          }
        }).finally(() => {
          this.bgRefreshing.delete(key);
        });
      }
      return cached.data;
    }

    // No cache or stale not allowed — deduplicate concurrent callers for the same key
    if (this.inFlight.has(key)) {
      return this.inFlight.get(key);
    }
    const fetchPromise = fetchFn().then(data => {
      if (data) this.set(key, data, ttl);
      return data;
    }).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, fetchPromise);
    return fetchPromise;
  },

  // Clear specific cache entries by pattern
  clearPattern(pattern) {
    for (const key of this.cache.keys()) {
      if (key.includes(pattern)) {
        this.cache.delete(key);
        this.accessOrder.delete(key);
      }
    }
  },

  // Clear all cache
  clear() {
    this.cache.clear();
    this.accessOrder.clear();
  }
};

// Latency Tracker - records per-endpoint API and frontend operation durations (rolling window)
// Used by the admin dashboard to surface slow endpoints and operations for debugging
const latencyTracker = {
  WINDOW_SIZE: 100, // Keep last 100 samples per endpoint

  data: new Map(), // normalized endpoint → { samples: number[], count: number, errors: number, type: string }

  // Strip query params and replace long token addresses / numeric IDs with :id
  normalize(endpoint) {
    let path = endpoint.split('?')[0];
    // Replace base58 Solana addresses (32+ chars) and long hex strings with :id
    path = path.replace(/\/[A-Za-z0-9]{32,}/g, '/:id');
    // Replace trailing numeric IDs (e.g. /submissions/42)
    path = path.replace(/\/\d+$/g, '/:id');
    return path;
  },

  record(endpoint, durationMs, success = true, type = 'api') {
    const key = this.normalize(endpoint);
    if (!this.data.has(key)) {
      this.data.set(key, { samples: new Array(this.WINDOW_SIZE), writeIdx: 0, filled: 0, count: 0, errors: 0, type });
    }
    const entry = this.data.get(key);
    entry.count++;
    if (!success) entry.errors++;
    // Circular buffer: O(1) write, no shift() needed
    entry.samples[entry.writeIdx] = Math.round(durationMs);
    entry.writeIdx = (entry.writeIdx + 1) % this.WINDOW_SIZE;
    if (entry.filled < this.WINDOW_SIZE) entry.filled++;
  },

  // Return per-endpoint summary sorted by call count (descending)
  getSummary() {
    const results = [];
    for (const [key, entry] of this.data) {
      if (entry.filled === 0) continue;
      const sorted = entry.samples.slice(0, entry.filled).sort((a, b) => a - b);
      const n = sorted.length;
      const avg = Math.round(sorted.reduce((s, v) => s + v, 0) / n);
      const p95 = sorted[Math.min(Math.floor(n * 0.95), n - 1)];
      results.push({
        endpoint: key,
        type: entry.type || 'api',
        count: entry.count,
        errors: entry.errors,
        avg,
        p95,
        min: sorted[0],
        max: sorted[n - 1],
        last: entry.samples[(entry.writeIdx + this.WINDOW_SIZE - 1) % this.WINDOW_SIZE]
      });
    }
    return results.sort((a, b) => b.count - a.count);
  }
};

// Default request timeout — must exceed server-side REQUEST_TIMEOUT (30s) so the server
// gets a chance to respond with an error rather than the client aborting first.
const DEFAULT_REQUEST_TIMEOUT = (typeof config !== 'undefined' && config.api?.timeout) || 35000;

// Most mints POST /api/tokens/batch accepts in one call (backend routes/tokens.js MAX_BATCH_SIZE)
const TOKEN_BATCH_MAX = 50;

// Global 429 rate-limit awareness: when set, auto-refresh and background requests should back off
let _rateLimitedUntil = 0;
function isRateLimited() { return Date.now() < _rateLimitedUntil; }

// API Client
const api = {
  // King of the Pill (home banner, list chips, token page badge): the featured token
  // or null, fetched once per page visit and shared by every caller.
  _kingOfPill: null,
  kingOfPill() {
    if (!this._kingOfPill) {
      this._kingOfPill = this.request('/api/tokens/king-of-pill')
        .then(d => (d && d.token && d.token.mintAddress ? d.token : null))
        .catch(() => null);
    }
    return this._kingOfPill;
  },

  // Generic fetch wrapper with timeout and exponential backoff retry logic
  async request(endpoint, options = {}) {
    const url = `${API_BASE_URL}${endpoint}`;
    const maxRetries = options.retries || (typeof config !== 'undefined' ? config.api?.retries : 2) || 2;
    const timeout = options.timeout || DEFAULT_REQUEST_TIMEOUT;
    const _t0 = performance.now();
    let lastError;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      // Create AbortController for request timeout
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeout);

      try {
        // Only declare a JSON body when there is one: on a bodiless GET the
        // non-safelisted Content-Type forces a CORS preflight per URL.
        const headers = {
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...options.headers
        };

        const response = await fetch(url, {
          ...options,
          cache: 'no-store',
          signal: controller.signal,
          headers
        });

        clearTimeout(timeoutId);

        // Parse JSON safely — non-JSON responses (HTML error pages) won't crash
        let data;
        try {
          data = await response.json();
        } catch (parseError) {
          if (!response.ok) {
            const error = new Error(`HTTP ${response.status}`);
            error.status = response.status;
            throw error;
          }
          throw new Error('Invalid JSON response from server');
        }

        if (!response.ok) {
          // Check for Retry-After header on 429/503 errors
          const retryAfter = response.headers.get('Retry-After');
          const error = new Error(data.error || `HTTP ${response.status}`);
          error.status = response.status;
          error.code = data.code;
          error.retryAfter = retryAfter ? parseInt(retryAfter) : null;
          throw error;
        }

        latencyTracker.record(endpoint, performance.now() - _t0, true);
        return data;
      } catch (error) {
        clearTimeout(timeoutId);

        // Handle abort (timeout)
        if (error.name === 'AbortError') {
          lastError = new Error(`Request timed out after ${timeout}ms`);
          lastError.code = 'TIMEOUT';
        } else {
          lastError = error;
        }

        // Don't retry on 4xx errors (client errors) except 429 (rate limit)
        if (error.status >= 400 && error.status < 500 && error.status !== 429) {
          break;
        }
        // Global 429/503 awareness: suppress background fetches for the retry-after window.
        // A 503 'rpc_unavailable' (holders endpoint) means an upstream RPC failed, not that
        // our server is overloaded — the caller shows its own retry message.
        // Fire-and-forget callers (page-view POST) opt out with options.noGlobalBackoff.
        if ((error.status === 429 || error.status === 503) && error.message !== 'rpc_unavailable' && !options.noGlobalBackoff) {
          const wasAlreadyLimited = isRateLimited();
          const backoff = (error.retryAfter || 60) * 1000;
          _rateLimitedUntil = Math.max(_rateLimitedUntil, Date.now() + backoff);
          // Show toast once when rate limiting first kicks in (not on every retry)
          if (!wasAlreadyLimited && typeof toast !== 'undefined') {
            toast.warning('Server is busy — data may be delayed. Retrying automatically.');
          }
        }

        if (attempt < maxRetries - 1) {
          // Use Retry-After header if available, otherwise exponential backoff
          let delay;
          if (error.retryAfter) {
            delay = Math.min(error.retryAfter * 1000, 30000);
          } else {
            // Exponential backoff with jitter to prevent thundering herd
            const baseDelay = Math.pow(2, attempt) * 1000; // 1s, 2s, 4s...
            const jitter = Math.random() * 1000; // 0-1s random jitter
            delay = Math.min(baseDelay + jitter, 30000); // Cap at 30s
          }
          await new Promise(r => setTimeout(r, delay));
        }
      }
    }

    // Don't log full error details in production console
    if (typeof config !== 'undefined' && config.app?.debug) {
      console.error(`API Error (${endpoint}):`, lastError.message);
    }
    latencyTracker.record(endpoint, performance.now() - _t0, false);
    throw lastError;
  },

  // Health check
  async health() {
    return this.request('/health');
  },

  async healthDetailed() {
    return this.request('/health/detailed');
  },

  // Token endpoints - with frontend caching for responsiveness
  tokens: {
    async list(params = {}) {
      const query = new URLSearchParams(params).toString();
      const endpoint = `/api/tokens${query ? `?${query}` : ''}`;
      const cacheKey = apiCache.key('tokens:list', params);

      // Don't use stale cache for pagination - user expects fresh data when changing pages
      // Only use stale-while-revalidate for same-page refreshes (offset=0 or not specified)
      const offset = parseInt(params.offset) || 0;
      const allowStale = offset === 0;

      return apiCache.getOrFetch(
        cacheKey,
        () => api.request(endpoint),
        apiCache.TTL.tokenList,
        allowStale
      );
    },

    async get(mint, options = {}) {
      const cacheKey = `tokens:detail:${mint}`;
      const skipCache = options.fresh === true;

      if (!skipCache) {
        const cached = apiCache.get(cacheKey);
        if (cached) return cached.data;

        // Seed cache from sessionStorage preview (set by list page on click-through)
        // so the first get() returns instantly; full data replaces on next fetch
        try {
          const raw = sessionStorage.getItem('token_preview');
          if (raw) {
            // Always clear on read — prevents stale previews from persisting
            sessionStorage.removeItem('token_preview');
            const parsed = JSON.parse(raw);
            if (parsed && parsed.mint === mint && parsed.ts && Date.now() - parsed.ts < 30000) {
              apiCache.set(cacheKey, parsed.data, 5000); // 5s — just long enough for initial render
              return parsed.data;
            }
          }
        } catch (_) {}
      }

      const data = await api.request(`/api/tokens/${mint}`);
      apiCache.set(cacheKey, data, apiCache.TTL.tokenDetail);
      return data;
    },

    async getPrice(mint) {
      const cacheKey = `tokens:price:${mint}`;

      return apiCache.getOrFetch(
        cacheKey,
        () => api.request(`/api/tokens/${mint}/price`),
        apiCache.TTL.price,
        true
      );
    },

    async search(query, { dexFilter = false } = {}) {
      const dexParam = dexFilter ? '&dex=1' : '';
      const cacheKey = `tokens:search:${query.toLowerCase()}${dexParam}`;

      return apiCache.getOrFetch(
        cacheKey,
        () => api.request(`/api/tokens/search?q=${encodeURIComponent(query)}${dexParam}`),
        apiCache.TTL.search,
        true
      );
    },

    // Batch fetch multiple tokens in one request (optimized for watchlist)
    // Reduces N individual requests to 1 batch request
    async getBatch(mints) {
      if (!mints || mints.length === 0) {
        return [];
      }

      // For small batches, still use batch endpoint for consistency
      // but check cache first for each token
      const uncached = [];
      const cachedResults = [];

      for (const mint of mints) {
        // Check both detail cache (full data) and batch cache (partial data)
        const detail = apiCache.get(`tokens:detail:${mint}`);
        const batch = apiCache.get(`tokens:batch:${mint}`);
        if (detail) {
          cachedResults.push(detail.data);
        } else if (batch) {
          cachedResults.push(batch.data);
        } else {
          uncached.push(mint);
        }
      }

      // If all cached, return immediately
      if (uncached.length === 0) {
        // Return in original order
        return mints.map(mint => cachedResults.find(t => t.address === mint || t.mintAddress === mint)).filter(Boolean);
      }

      // Fetch uncached tokens via batch endpoint, in chunks: the server refuses more than
      // TOKEN_BATCH_MAX mints per call (400), and a watchlist may hold 100
      try {
        const chunks = [];
        for (let i = 0; i < uncached.length; i += TOKEN_BATCH_MAX) {
          chunks.push(uncached.slice(i, i + TOKEN_BATCH_MAX));
        }
        // One failed chunk keeps the others' tokens
        const settled = await Promise.allSettled(chunks.map(chunk => api.request('/api/tokens/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mints: chunk })
        })));
        const batchData = [];
        for (const r of settled) {
          if (r.status === 'fulfilled' && Array.isArray(r.value)) batchData.push(...r.value);
        }
        if (batchData.length === 0 && settled.some(r => r.status === 'rejected')) {
          throw settled.find(r => r.status === 'rejected').reason;
        }

        // Cache each result under a batch-specific key to avoid polluting the
        // detail cache (batch tokens lack liquidity, holders, supply, age, etc.)
        for (const token of batchData) {
          if (token && (token.address || token.mintAddress)) {
            apiCache.set(`tokens:batch:${token.address || token.mintAddress}`, token, apiCache.TTL.tokenDetail);
          }
        }

        // Combine cached and fetched, maintaining original order
        const allResults = [...cachedResults, ...batchData];
        return mints.map(mint => allResults.find(t => t.address === mint || t.mintAddress === mint)).filter(Boolean);
      } catch (error) {
        console.error('Batch token fetch failed:', error.message);
        // Fallback: return whatever we had cached
        return cachedResults;
      }
    },

    async getPools(mint) {
      const cacheKey = `tokens:pools:${mint}`;

      return apiCache.getOrFetch(
        cacheKey,
        async () => {
          try {
            return await api.request(`/api/tokens/${mint}/pools`);
          } catch (error) {
            console.warn('Pools endpoint not available:', error.message);
            return [];
          }
        },
        apiCache.TTL.pools,
        true
      );
    },

    async getHolders(mint, { fresh = false } = {}) {
      const cacheKey = `tokens:holders:${mint}`;
      const url = fresh ? `/api/tokens/${mint}/holders?fresh=true` : `/api/tokens/${mint}/holders`;
      return apiCache.getOrFetch(
        cacheKey,
        () => api.request(url),
        apiCache.TTL.pools, // reuse pools TTL (5min)
        true
      );
    },

    async getHolderHoldTimes(mint) {
      const cacheKey = `tokens:hold-times:${mint}`;
      return apiCache.getOrFetch(
        cacheKey,
        () => api.request(`/api/tokens/${mint}/holders/hold-times`),
        30000,  // Short 30s TTL — this is polled frequently for freshness
        false   // Never return stale data — we need fresh computed status
      );
    },

    async getDiamondHands(mint) {
      const cacheKey = `tokens:diamond-hands:${mint}`;
      return apiCache.getOrFetch(
        cacheKey,
        () => api.request(`/api/tokens/${mint}/holders/diamond-hands`),
        30000,
        false
      );
    },

    async getHolderHistory(mint, days = 30) {
      const cacheKey = `tokens:holder-history:${mint}:${days}`;
      // Only serve from cache when the history is non-empty — an empty cached result
      // means no snapshot has been taken yet and we must re-check on every page load.
      const cached = apiCache.get(cacheKey);
      if (cached && cached.fresh && cached.data?.history?.length > 0) {
        return cached.data;
      }
      const data = await api.request(`/api/tokens/${mint}/holder-history?days=${days}`);
      if (data?.history?.length > 0) {
        apiCache.set(cacheKey, data, 6 * 60 * 60 * 1000);
      }
      return data;
    },

    async getHolderBalance(mint, wallet) {
      // Don't cache holder balances - need fresh data for voting
      return api.request(`/api/tokens/${mint}/holder/${wallet}`);
    },

    // Record a page view for a token (fire-and-forget, non-blocking)
    async recordView(mint) {
      try {
        // Single attempt, no global "Server is busy" backoff: a rate-limited view
        // POST should not pause price refresh or toast the user
        return await api.request(`/api/tokens/${mint}/view`, { method: 'POST', retries: 1, noGlobalBackoff: true });
      } catch (error) {
        // Non-critical - silently fail. Return null (not { views: 0 }) so the
        // caller keeps the real count it already shows.
        console.warn('View tracking failed:', error.message);
        return null;
      }
    },

    // Get view count for a token
    async getViews(mint) {
      try {
        return await api.request(`/api/tokens/${mint}/views`);
      } catch (error) {
        return { views: 0 };
      }
    },

    // Invalidate cache for a specific token
    invalidateCache(mint) {
      apiCache.clearPattern(`tokens:detail:${mint}`);
    },

    // Community leaderboards
    async leaderboardWatchlist(params = {}) {
      const query = new URLSearchParams(params).toString();
      const cacheKey = `tokens:leaderboard:watchlist:${query}`;
      return apiCache.getOrFetch(
        cacheKey,
        () => api.request(`/api/tokens/leaderboard/watchlist?${query}`),
        apiCache.TTL.tokenList,
        true
      );
    },

    async leaderboardConviction(params = {}, options = {}) {
      const query = new URLSearchParams(params).toString();
      const cacheKey = `tokens:leaderboard:conviction:${query}`;
      // fresh: bypass the client cache for this one request (and refill it),
      // without evicting the entry the other home tabs share.
      if (options.fresh === true) {
        const data = await api.request(`/api/tokens/leaderboard/conviction?${query}`);
        if (data) apiCache.set(cacheKey, data, apiCache.TTL.tokenList);
        return data;
      }
      return apiCache.getOrFetch(
        cacheKey,
        () => api.request(`/api/tokens/leaderboard/conviction?${query}`),
        apiCache.TTL.tokenList,
        true
      );
    },

    async benchmarks() {
      return apiCache.getOrFetch(
        'tokens:benchmarks',
        () => api.request('/api/tokens/benchmarks'),
        5 * 60 * 1000,
        true
      );
    }
  },

  // New Pairs (the Emerging Cults finder): one ranked list per window. The server rebuilds it
  // at most once a minute, so a minute here costs nothing in freshness; ages on the page keep
  // ticking from the read times in the payload. One attempt: the tab has its own retry.
  newPairs: {
    async list(window = '7d') {
      return apiCache.getOrFetch(
        `newpairs:list:${window}`,
        () => api.request(`/api/new-pairs?window=${encodeURIComponent(window)}`, { retries: 1, noGlobalBackoff: true }),
        60 * 1000,
        true
      );
    },

    // One token for the lite page (pair.html): { curated: true } for a curated mint, the full
    // payload otherwise, 404 NOT_LISTED when the finder does not list it.
    async token(mint) {
      return apiCache.getOrFetch(
        `newpairs:token:${mint}`,
        () => api.request(`/api/new-pairs/${encodeURIComponent(mint)}`, { retries: 1, noGlobalBackoff: true }),
        60 * 1000,
        true
      );
    }
  },

  // Watchlist endpoints
  watchlist: {
    async get(wallet) {
      return api.request(`/api/watchlist/${wallet}`);
    },

    // No signature: the server takes watchlist writes for the connected wallet as they are.
    // Add is idempotent, so the normal retries are safe.
    async add(wallet, tokenMint) {
      return api.request('/api/watchlist', {
        method: 'POST',
        body: JSON.stringify({ wallet, tokenMint })
      });
    },

    // retries: 1 - a retried remove that already went through answers 404 'not in watchlist'
    async remove(wallet, tokenMint) {
      return api.request('/api/watchlist', {
        method: 'DELETE',
        retries: 1,
        body: JSON.stringify({ wallet, tokenMint })
      });
    },

    async check(wallet, tokenMint) {
      return api.request('/api/watchlist/check', {
        method: 'POST',
        body: JSON.stringify({ wallet, tokenMint })
      });
    },

    async checkBatch(wallet, tokenMints) {
      return api.request('/api/watchlist/check-batch', {
        method: 'POST',
        body: JSON.stringify({ wallet, tokenMints })
      });
    },

    async getCount(wallet) {
      return api.request(`/api/watchlist/${wallet}/count`);
    }
  },

  // Sentiment endpoints
  sentiment: {
    async get(mint, wallet) {
      const query = wallet ? `?wallet=${wallet}` : '';
      return api.request(`/api/sentiment/${mint}${query}`);
    },
    // auth = { signature, signatureTimestamp } over
    // `HolDEX Sentiment: <sentiment> on <mint> for <wallet> at <ts>`
    async cast(mint, sentimentType, wallet, auth = {}) {
      return api.request(`/api/sentiment/${mint}`, {
        method: 'POST',
        retries: 1, // single-use signature: a retry is always a replay
        body: JSON.stringify({ voterWallet: wallet, sentiment: sentimentType, ...auth })
      });
    }
  },

  // Curated token list endpoints
  curated: {
    async list() {
      const cacheKey = 'curated:list';
      return apiCache.getOrFetch(
        cacheKey,
        () => api.request('/api/curated'),
        apiCache.TTL.tokenList,
        true
      );
    },
    async get(mint) {
      return api.request(`/api/curated/${mint}`);
    }
  }
};

// Toast notification system
// Styles are now in config.js (holdex-shared-styles) to prevent duplication
const toast = {
  container: null,

  init() {
    if (this.container) return;

    this.container = document.createElement('div');
    this.container.id = 'toast-container';
    this.container.className = 'toast-container';
    document.body.appendChild(this.container);
    // Styles are injected by config.js - no duplicate injection needed
  },

  show(message, type = 'info', duration = 4000) {
    this.init();

    const icons = {
      success: '✓',
      error: '✕',
      info: 'ℹ',
      warning: '⚠'
    };

    const toastEl = document.createElement('div');
    toastEl.className = `toast ${type}`;

    // Build toast using DOM methods for XSS safety
    const iconSpan = document.createElement('span');
    iconSpan.className = 'toast-icon';
    iconSpan.textContent = icons[type] || icons.info;

    const messageSpan = document.createElement('span');
    messageSpan.className = 'toast-message';
    messageSpan.textContent = message; // Safe: textContent escapes HTML

    const closeBtn = document.createElement('button');
    closeBtn.className = 'toast-close';
    closeBtn.textContent = '×';
    closeBtn.onclick = () => toastEl.remove();

    toastEl.appendChild(iconSpan);
    toastEl.appendChild(messageSpan);
    toastEl.appendChild(closeBtn);

    this.container.appendChild(toastEl);

    if (duration > 0) {
      setTimeout(() => {
        toastEl.classList.add('hiding');
        setTimeout(() => toastEl.remove(), 300);
      }, duration);
    }

    return toastEl;
  },

  success(message, duration) { return this.show(message, 'success', duration); },
  error(message, duration) { return this.show(message, 'error', duration); },
  info(message, duration) { return this.show(message, 'info', duration); },
  warning(message, duration) { return this.show(message, 'warning', duration); }
};

// Utility functions
const utils = {
  // Escape HTML to prevent XSS attacks - USE THIS for any user-generated content
  // Encodes <, >, &, " and ' so the result is safe in both text nodes and attribute values
  escapeHtml(text) {
    if (text === null || text === undefined) return '';
    const div = document.createElement('div');
    div.textContent = String(text);
    return div.innerHTML
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  // Pending data indicator (timer icon) - shown when data hasn't been fetched yet
  pendingIndicator: '<span class="data-pending" title="Click to load price data"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></span>',

  // Format currency with smart decimals
  // showPending: if true, shows timer icon for $0 values instead of "$0.00"
  formatPrice(price, decimals = 6, showPending = false) {
    if (!price || price === 0) {
      return showPending ? this.pendingIndicator : '$0.00';
    }

    const num = Number(price);
    if (isNaN(num)) return showPending ? this.pendingIndicator : '$0.00';

    if (num < 0.000001) {
      return `$${num.toExponential(2)}`;
    }

    if (num < 0.0001) {
      return `$${num.toFixed(8)}`;
    }

    if (num < 0.01) {
      return `$${num.toFixed(decimals)}`;
    }

    if (num < 1) {
      return `$${num.toFixed(4)}`;
    }

    if (num < 1000) {
      return `$${num.toFixed(2)}`;
    }

    return `$${num.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  },

  // Format large numbers with suffix
  // showPending: if true, shows timer icon for $0/null values
  formatNumber(num, prefix = '$', showPending = false) {
    if (!num && num !== 0) return showPending ? this.pendingIndicator : '--';

    const n = Number(num);
    if (isNaN(n)) return showPending ? this.pendingIndicator : '--';

    // Show pending for zero values when flag is set
    if (n === 0 && showPending) return this.pendingIndicator;

    if (n >= 1e12) return `${prefix}${(n / 1e12).toFixed(2)}T`;
    if (n >= 1e9) return `${prefix}${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `${prefix}${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `${prefix}${(n / 1e3).toFixed(2)}K`;

    return `${prefix}${n.toFixed(2)}`;
  },

  // Format percentage change
  // showPending: if true, shows timer icon for null/undefined values
  formatChange(change, showPending = false) {
    if (change === null || change === undefined) return showPending ? this.pendingIndicator : '--';

    const num = Number(change);
    if (isNaN(num)) return showPending ? this.pendingIndicator : '--';

    const formatted = Math.abs(num).toFixed(2);
    const prefix = num >= 0 ? '+' : '-';
    return `${prefix}${formatted}%`;
  },

  // Truncate address
  truncateAddress(address, start = 4, end = 4) {
    if (!address) return '';
    if (address.length <= start + end + 3) return address;
    return `${address.slice(0, start)}...${address.slice(-end)}`;
  },

  // Copy to clipboard with feedback
  async copyToClipboard(text, showToast = true) {
    try {
      await navigator.clipboard.writeText(text);
      if (showToast) {
        toast.success('Copied to clipboard!');
      }
      return true;
    } catch {
      if (showToast) {
        toast.error('Failed to copy');
      }
      return false;
    }
  },

  // Debounce function
  debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func(...args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  },

  // Throttle function
  throttle(func, limit) {
    let inThrottle;
    return function(...args) {
      if (!inThrottle) {
        func.apply(this, args);
        inThrottle = true;
        setTimeout(() => inThrottle = false, limit);
      }
    };
  },

  // Get URL parameter
  getUrlParam(name) {
    const params = new URLSearchParams(window.location.search);
    const value = params.get(name);
    // The token page shows its address as /share/<mint> (see tokenDetail.useShareableUrl), so
    // the mint is read from the path when the query has none.
    if (value === null && name === 'mint') {
      const m = /^\/share\/([1-9A-HJ-NP-Za-km-z]{32,44})\/?$/.exec(window.location.pathname);
      if (m) return m[1];
    }
    return value;
  },

  // Set URL parameter without reload
  setUrlParam(name, value) {
    const url = new URL(window.location);
    if (value) {
      url.searchParams.set(name, value);
    } else {
      url.searchParams.delete(name);
    }
    window.history.replaceState({}, '', url);
  },

  // Format relative time
  formatTimeAgo(date) {
    const now = new Date();
    const d = new Date(date);
    const seconds = Math.floor((now - d) / 1000);

    if (seconds < 60) return 'just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;

    return d.toLocaleDateString();
  },

  // Format age duration (without "ago" suffix — suitable for stat labels)
  formatAge(date) {
    const now = new Date();
    const d = new Date(date);
    const seconds = Math.floor((now - d) / 1000);

    if (seconds < 0) return 'N/A';
    if (seconds < 60) return '< 1m';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
    const days = Math.floor(seconds / 86400);
    if (days < 30) return `${days}d`;
    if (days < 365) return `${Math.floor(days / 30)}mo`;
    const years = Math.floor(days / 365);
    const remainingMonths = Math.floor((days % 365) / 30);
    return remainingMonths > 0 ? `${years}y ${remainingMonths}mo` : `${years}y`;
  },

  // Compact age for chips: just the largest unit (5h, 12d, 3mo, 1y). Null when unknown.
  formatAgeShort(date) {
    if (!date) return null;
    const ms = Date.now() - new Date(date).getTime();
    if (!isFinite(ms) || ms < 0) return null;
    const minutes = Math.floor(ms / 60000);
    if (minutes < 60) return `${Math.max(minutes, 1)}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}d`;
    if (days < 365) return `${Math.floor(days / 30)}mo`;
    return `${Math.floor(days / 365)}y`;
  },

  // Validate Solana address
  isValidSolanaAddress(address) {
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address);
  },

  // Validate URL
  isValidUrl(string) {
    try {
      const url = new URL(string);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  },

  // Default token logo - URL encoded to work safely in HTML attributes
  getDefaultLogo() {
    return 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2032%2032%22%3E%3Ccircle%20cx%3D%2216%22%20cy%3D%2216%22%20r%3D%2216%22%20fill%3D%22%231c1c21%22%2F%3E%3Ctext%20x%3D%2216%22%20y%3D%2221%22%20text-anchor%3D%22middle%22%20fill%3D%22%236b6b73%22%20font-size%3D%2214%22%3E%3F%3C%2Ftext%3E%3C%2Fsvg%3E';
  },

  // Pick the DexScreener pair that describes a token. /tokens/v1 returns every pair the token
  // is in, on either side, and a pair's priceUsd and info (logo, banner, socials) belong to its
  // base token. Prefers the deepest pair where the mint is the base; otherwise the deepest pair
  // at all, with side 'quote' so callers skip the base-only fields. Returns
  // { pair, side, token, priceUsd } or null; token is the pair's record for the mint itself.
  // Mirrors pickDexScreenerPair in backend/src/services/poolPricing.js.
  pickDexScreenerPair(pairs, mint) {
    if (!Array.isArray(pairs) || pairs.length === 0) return null;
    const liq = (p) => parseFloat(p?.liquidity?.usd) || 0;
    let bestBase = null;
    let bestAny = null;
    for (const pair of pairs) {
      const side = pair?.baseToken?.address === mint ? 'base'
        : pair?.quoteToken?.address === mint ? 'quote' : null;
      if (!side) continue;
      if (side === 'base' && (!bestBase || liq(pair) > liq(bestBase))) bestBase = pair;
      if (!bestAny || liq(pair) > liq(bestAny)) bestAny = pair;
    }
    let pair = pairs[0];
    let side = 'base';
    if (bestBase) pair = bestBase;
    else if (bestAny) { pair = bestAny; side = 'quote'; }
    // priceUsd is the base's; the quote's USD price is priceUsd / priceNative
    const usd = parseFloat(pair.priceUsd);
    const native = parseFloat(pair.priceNative);
    const priceUsd = !Number.isFinite(usd) ? null
      : side === 'base' ? usd
      : (native > 0 ? usd / native : null);
    return { pair, side, token: side === 'quote' ? pair.quoteToken : pair.baseToken, priceUsd };
  },

  // Route a token image (logo/banner) URL through our backend image proxy instead of
  // hotlinking the third-party host directly. The server fetches + caches the bytes once
  // and re-serves them from our own domain, so a rate-limited or hotlink-blocking gateway
  // (ipfs.io, Irys, ...) doesn't leave the image blank for every visitor — only the first
  // request after the cache expires ever touches the original host.
  // Leaves data: URIs and already-proxied/non-https URLs untouched.
  //
  // Returns null for anything a browser cannot load as an image, so the caller's default logo
  // applies: GeckoTerminal's "missing.png" placeholder (a relative path, which used to request
  // /missing.png from this site and 404), and other non-URLs. ipfs:// and ar:// go through a
  // gateway, and http is tried as https, since the page is https and the proxy fetches https only.
  proxyImageUrl(url) {
    if (!url || typeof url !== 'string') return null;
    url = url.trim();
    if (url.startsWith('data:image/') || url.includes('/api/image-proxy')) return url;
    if (/^ipfs:\/\//i.test(url)) url = 'https://ipfs.io/ipfs/' + url.replace(/^ipfs:\/\/(ipfs\/)?/i, '');
    else if (/^ar:\/\//i.test(url)) url = 'https://arweave.net/' + url.replace(/^ar:\/\//i, '');
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    if (parsed.protocol !== 'https:') return null;
    if (/\/missing(_[a-z]+)?\.png$/i.test(parsed.pathname)) return null;
    return `${API_BASE_URL}/api/image-proxy?url=${encodeURIComponent(parsed.href)}`;
  },

  // Attach the logo fallback that used to be written as an onerror="" attribute on each <img>.
  //
  // The site's CSP has no 'unsafe-inline' in script-src, so the browser refused every one of
  // those attributes outright - a logo that failed to load kept the broken-image icon instead of
  // swapping to the default, and each render logged a violation. Markup now carries the fallback
  // in data-fallback and calls this once the HTML is in the document.
  //
  // Pass the container that was just populated so only its images are walked. The swap happens
  // at most once per image, so a fallback that 404s in turn cannot loop the way
  // onerror="this.src=..." could without its own guard.
  bindImageFallbacks(root) {
    const scope = root || document;
    scope.querySelectorAll('img[data-fallback]').forEach((img) => {
      const fallback = img.dataset.fallback;
      img.removeAttribute('data-fallback');
      if (!fallback) return;
      img.addEventListener('error', () => this.handleImageError(img, fallback));
      // An image that already finished and decoded nothing failed before this ran, and its error
      // event is long gone - the listener above would never hear it.
      if (img.complete && img.naturalWidth === 0) this.handleImageError(img, fallback);
    });
  },

  // What to do when a token logo fails to load: retry a proxied image once, then fall back.
  //
  // A proxied logo usually fails for a passing reason - a 429 while a page loads a hundred logos
  // at once, or the proxy's upstream gateway timing out on a cold cache - and swapping straight to
  // the default left those tokens on the "?" logo until the next full page load. One delayed retry
  // (jittered, so a whole table does not retry in the same instant) recovers them; the default is
  // shown while it waits. The retry adds a throwaway query parameter so the browser does not hand
  // back the failed response it just got. A second failure is final.
  handleImageError(img, fallback) {
    fallback = fallback || img.dataset.fallback;
    if (!fallback) return;
    if ((img.getAttribute('src') || '') === fallback) return;
    if (this.retryProxiedImage(img, fallback)) return;
    img.src = fallback;
  },

  // The retry half of handleImageError, for images whose final failure is handled differently
  // (hidden rather than swapped). Schedules one jittered retry of a proxied image, showing
  // `placeholder` meanwhile if given, and returns true; returns false when the image is not
  // proxied or has already had its retry, so the caller applies its own fallback.
  retryProxiedImage(img, placeholder) {
    const src = img.getAttribute('src') || '';
    if (img.dataset.logoRetried || !src.includes('/api/image-proxy')) return false;
    img.dataset.logoRetried = '1';
    if (placeholder) img.src = placeholder;
    setTimeout(() => {
      if (img.isConnected) img.src = `${src}&retry=1`;
    }, 1500 + Math.random() * 2500);
    return true;
  },

  // Mark a horizontally scrolling element so its edges can show there is more to reach.
  //
  // The tab strip and the wide tables both scroll sideways on small screens with no fade, no
  // shadow and no scrollbar - at 390px the strip hides 94px and clips a tab mid-word, at 320px it
  // hides 164px. Nothing on screen said the content continued.
  //
  // Sets data-scroll-fade to "right", "left" or "both" while there is content past that edge, and
  // removes it entirely when the element fits, so the fade never lingers at the end of a scroll.
  bindScrollFade(el) {
    if (!el || el.dataset.scrollFadeBound) return;
    el.dataset.scrollFadeBound = '1';

    const update = () => {
      const slack = el.scrollWidth - el.clientWidth;
      if (slack <= 2) {
        el.removeAttribute('data-scroll-fade');
        return;
      }
      const atStart = el.scrollLeft <= 2;
      const atEnd = el.scrollLeft >= slack - 2;
      el.setAttribute('data-scroll-fade', atStart ? 'right' : atEnd ? 'left' : 'both');
    };

    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    // Content arrives after render, so re-measure when it changes size.
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      if (el.firstElementChild) ro.observe(el.firstElementChild);
    }
    update();
  },

  // Bind every scroller on the page that has not been bound yet.
  bindScrollFades(root) {
    const scope = root || document;
    scope.querySelectorAll('.main-view-tabs, .community-table-container, .table-container')
      .forEach(el => this.bindScrollFade(el));
  },

  // Create element with attributes
  createElement(tag, attrs = {}, children = []) {
    const el = document.createElement(tag);
    Object.entries(attrs).forEach(([key, value]) => {
      if (key === 'className') el.className = value;
      else if (key === 'innerHTML') el.innerHTML = value;
      else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
      else el.setAttribute(key, value);
    });
    children.forEach(child => {
      if (typeof child === 'string') el.appendChild(document.createTextNode(child));
      else if (child) el.appendChild(child);
    });
    return el;
  },

  // Mobile/Touch Device Detection
  isTouchDevice() {
    return (('ontouchstart' in window) ||
      (navigator.maxTouchPoints > 0) ||
      (navigator.msMaxTouchPoints > 0));
  },

  // Check if device is mobile based on screen width
  isMobile() {
    return window.innerWidth <= 768;
  },

  // Check if device is in landscape orientation
  isLandscape() {
    return window.innerWidth > window.innerHeight;
  },

  // Add touch feedback class on touch
  addTouchFeedback(element, activeClass = 'touch-active') {
    if (!element || !this.isTouchDevice()) return;

    element.addEventListener('touchstart', () => {
      element.classList.add(activeClass);
    }, { passive: true });

    element.addEventListener('touchend', () => {
      setTimeout(() => element.classList.remove(activeClass), 100);
    }, { passive: true });

    element.addEventListener('touchcancel', () => {
      element.classList.remove(activeClass);
    }, { passive: true });
  },

  // Prevent double-tap zoom on specific element
  preventDoubleTapZoom(element) {
    if (!element) return;
    let lastTap = 0;
    element.addEventListener('touchend', (e) => {
      const now = Date.now();
      if (now - lastTap < 300) {
        e.preventDefault();
      }
      lastTap = now;
    }, { passive: false });
  },

  // Initialize mobile optimizations
  initMobileOptimizations() {
    // Add touch class to body if touch device
    if (this.isTouchDevice()) {
      document.body.classList.add('touch-device');
    }

    // Update on orientation change
    window.addEventListener('orientationchange', () => {
      document.body.classList.toggle('landscape', this.isLandscape());
    });

    // Set initial orientation class
    document.body.classList.toggle('landscape', this.isLandscape());

    // Handle viewport height changes (iOS Safari address bar)
    const setVh = () => {
      const vh = window.innerHeight * 0.01;
      document.documentElement.style.setProperty('--vh', `${vh}px`);
    };
    setVh();
    window.addEventListener('resize', this.debounce(setVh, 100));

    // Initialize table scroll indicators
    this.initTableScrollIndicators();

    // Initialize hamburger menu
    this.initHamburgerMenu();
  },

  // Hamburger menu for mobile navigation.
  // Dropdown is appended to <body> with position:fixed.
  // (overflow-x:hidden was removed from html/body so position:fixed works.)
  initHamburgerMenu() {
    if (this._hamburgerInitialized) return;
    const hamburger = document.getElementById('nav-hamburger');
    const headerNav = document.getElementById('main-nav');
    if (!hamburger || !headerNav) return;
    this._hamburgerInitialized = true;

    // Build dropdown from scratch — avoids .nav class to prevent style conflicts
    const dropdown = document.createElement('div');
    dropdown.className = 'mobile-nav-menu';
    dropdown.setAttribute('role', 'navigation');
    dropdown.setAttribute('aria-label', 'Mobile navigation');

    // Copy links from the header nav
    headerNav.querySelectorAll('.nav-link').forEach(link => {
      const a = document.createElement('a');
      a.href = link.href;
      a.className = 'mobile-nav-link';
      a.textContent = link.textContent.trim();
      // External tabs (TrenchScanner) open in a new tab on mobile too.
      if (link.target) a.target = link.target;
      if (link.rel) a.rel = link.rel;
      if (link.classList.contains('active')) a.classList.add('active');
      dropdown.appendChild(a);
    });

    // Move the real wallet button into the dropdown (only on mobile)
    const walletBtn = document.getElementById('connect-wallet');
    if (walletBtn && window.matchMedia('(max-width: 768px)').matches) {
      const wrapper = document.createElement('div');
      wrapper.className = 'mobile-nav-wallet';
      wrapper.appendChild(walletBtn);
      dropdown.appendChild(wrapper);
    }

    document.body.appendChild(dropdown);

    const closeMobileNav = () => {
      dropdown.classList.remove('open');
      hamburger.classList.remove('active');
      hamburger.setAttribute('aria-expanded', 'false');
    };

    const openMobileNav = () => {
      dropdown.classList.add('open');
      hamburger.classList.add('active');
      hamburger.setAttribute('aria-expanded', 'true');
    };

    hamburger.addEventListener('click', (e) => {
      e.stopPropagation();
      if (dropdown.classList.contains('open')) {
        closeMobileNav();
      } else {
        openMobileNav();
      }
    });

    // Close menu when a link is clicked
    dropdown.querySelectorAll('.mobile-nav-link').forEach(link => {
      link.addEventListener('click', closeMobileNav);
    });

    // Close when clicking outside
    document.addEventListener('click', (e) => {
      if (dropdown.classList.contains('open') &&
          !dropdown.contains(e.target) && !hamburger.contains(e.target)) {
        closeMobileNav();
      }
    });

    // Close on Escape
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && dropdown.classList.contains('open')) {
        closeMobileNav();
      }
    });

    // Store references
    this._mobileDropdown = dropdown;
    this._closeMobileNav = closeMobileNav;
  },

  // Handle horizontal scroll indicators for tables
  // Keep the edge fades in sync as tables and tab strips come and go.
  //
  // This previously toggled a .scroll-end class on .token-table-container. Neither existed: the
  // class was styled nowhere in the stylesheet, and no page renders that container class - the
  // real ones are .community-table-container and .table-container. So it measured scroll state
  // and threw the answer away. It now drives the data-scroll-fade attribute instead.
  initTableScrollIndicators() {
    this.bindScrollFades();

    // Tables are rendered after their page's data arrives, so catch the ones added later.
    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType !== 1) return;
          if (node.matches?.('.main-view-tabs, .community-table-container, .table-container')) {
            this.bindScrollFade(node);
          }
          this.bindScrollFades(node);
        });
      });
    });

    const observeTarget = document.querySelector('main') || document.querySelector('.content') || document.body;
    observer.observe(observeTarget, { childList: true, subtree: true });
  }
};

// Loading state manager
const loading = {
  show(element, text = 'Loading...') {
    if (!element) return;
    element.dataset.originalContent = element.innerHTML;
    // Escape text to prevent XSS if callers ever pass dynamic content
    const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    element.innerHTML = `
      <div class="loading-state">
        <div class="loading-spinner"></div>
        <span>${escaped}</span>
      </div>
    `;
    element.classList.add('is-loading');
  },

  hide(element) {
    if (!element) return;
    if (element.dataset.originalContent) {
      element.innerHTML = element.dataset.originalContent;
      delete element.dataset.originalContent;
    }
    element.classList.remove('is-loading');
  }
};

// Initialize hamburger menu as soon as DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  utils.initHamburgerMenu();
});

// Export for modules (if using)
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { api, apiCache, utils, toast, loading };
}
