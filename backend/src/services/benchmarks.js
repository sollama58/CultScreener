/**
 * SOL and BTC price and 24h change for the "vs SOL" tab (GET /api/tokens/benchmarks) and the
 * admin refresh button.
 *
 * The tab used to read CoinGecko's keyless public API alone. That API allows a few calls a
 * minute per IP and Render's outbound IPs are shared, so it often answered 429; with no
 * last-good copy (a fresh deploy, an evicted key) the tab showed "--" for both prices and every
 * vs SOL / vs BTC cell (2026-12-10). Now:
 *   1. CoinGecko, through the Pro API when COINGECKO_API_KEY is set (as the admin refresh
 *      already did), and the public API otherwise or after the key is rejected;
 *   2. Coinbase Exchange's keyless 24h stats fill whatever CoinGecko left out;
 *   3. the last-good copy fills what both left out.
 * Only a complete answer is cached for the full 5 minutes. An incomplete one is cached for 30s,
 * so one upstream blip no longer pins "--" on the tab for five minutes.
 */
const axios = require('axios');
const { cache, TTL } = require('./cache');
const { rateLimitedRequest } = require('./rateLimiter');

const CACHE_KEY = 'benchmarks:sol-btc';
const LAST_GOOD_KEY = 'benchmarks:sol-btc:last-good';
const INCOMPLETE_TTL = TTL.SHORT;
const TIMEOUT_MS = 8000;

// Set after the first 401 so a rejected key is not retried on every refresh
let proKeyRejected = false;

const num = (v) => {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : null;
};

async function fromCoinGecko() {
  const key = process.env.COINGECKO_API_KEY || '';
  const params = { ids: 'solana,bitcoin', vs_currencies: 'usd', include_24hr_change: true };
  const get = (base, headers) => axios.get(`${base}/simple/price`, {
    params, timeout: TIMEOUT_MS, headers: { Accept: 'application/json', ...headers },
  });

  let data;
  if (key && !proKeyRejected) {
    try {
      data = (await get('https://pro-api.coingecko.com/api/v3', { 'x-cg-pro-api-key': key })).data;
    } catch (err) {
      if (err.response?.status === 401 || err.response?.status === 403) {
        proKeyRejected = true;
        console.warn('[benchmarks] CoinGecko Pro key rejected; using the public API');
      } else {
        throw err;
      }
    }
  }
  if (!data) {
    data = (await rateLimitedRequest('coingeckoPublic', () => get('https://api.coingecko.com/api/v3', {}))).data;
  }
  data = data || {};
  return {
    sol: { price: num(data.solana?.usd), priceChange24h: num(data.solana?.usd_24h_change) },
    btc: { price: num(data.bitcoin?.usd), priceChange24h: num(data.bitcoin?.usd_24h_change) },
  };
}

// Coinbase Exchange /stats: `last` and `open`, the price 24 hours ago (a rolling window, as
// CoinGecko's usd_24h_change is). Public, no key, about 10 requests a second per IP.
async function fromCoinbaseProduct(product) {
  const res = await rateLimitedRequest('coinbasePublic', () => axios.get(
    `https://api.exchange.coinbase.com/products/${product}/stats`,
    { timeout: TIMEOUT_MS, headers: { Accept: 'application/json' } }
  ));
  const last = num(res.data?.last);
  const open = num(res.data?.open);
  return {
    price: last,
    priceChange24h: last != null && open ? ((last - open) / open) * 100 : null,
  };
}

const complete = (a) => a?.price != null && a?.priceChange24h != null;

function fill(into, from) {
  if (!from) return;
  for (const asset of ['sol', 'btc']) {
    for (const field of ['price', 'priceChange24h']) {
      if (into[asset][field] == null && from[asset]?.[field] != null) into[asset][field] = from[asset][field];
    }
  }
}

async function compute() {
  const result = {
    sol: { price: null, priceChange24h: null },
    btc: { price: null, priceChange24h: null },
  };

  try {
    fill(result, await fromCoinGecko());
  } catch (err) {
    console.warn('[benchmarks] CoinGecko fetch failed:', err.message);
  }

  const missing = [['sol', 'SOL-USD'], ['btc', 'BTC-USD']].filter(([asset]) => !complete(result[asset]));
  if (missing.length) {
    const settled = await Promise.allSettled(missing.map(([, product]) => fromCoinbaseProduct(product)));
    const backup = {};
    settled.forEach((s, i) => {
      if (s.status === 'fulfilled') backup[missing[i][0]] = s.value;
      else console.warn(`[benchmarks] Coinbase ${missing[i][1]} fetch failed:`, s.reason?.message);
    });
    fill(result, backup);
  }

  const fresh = complete(result.sol) && complete(result.btc);
  if (!fresh) fill(result, await cache.get(LAST_GOOD_KEY).catch(() => null));
  result.updatedAt = Date.now();

  if (complete(result.sol) || complete(result.btc)) {
    if (fresh) await cache.set(LAST_GOOD_KEY, result, TTL.DAY);
    await cache.set(CACHE_KEY, result, fresh ? TTL.LONG : INCOMPLETE_TTL);
  }
  return result;
}

let inFlight = null;

/**
 * @param {{ force?: boolean }} [opts] force skips the cached copy (admin refresh)
 * @returns {Promise<{sol:{price:number|null,priceChange24h:number|null},btc:{price:number|null,priceChange24h:number|null},updatedAt:number}>}
 */
async function getBenchmarks({ force = false } = {}) {
  if (!force) {
    const cached = await cache.get(CACHE_KEY).catch(() => undefined);
    if (cached) return cached;
  }
  // Concurrent misses share one round of upstream calls
  if (!inFlight) inFlight = compute().finally(() => { inFlight = null; });
  return inFlight;
}

module.exports = {
  getBenchmarks,
  CACHE_KEY,
  LAST_GOOD_KEY,
  _test: { reset() { proKeyRejected = false; inFlight = null; } },
};
