/**
 * The vs SOL benchmarks: CoinGecko first, Coinbase for what it leaves out, the last-good copy
 * after that, and only a complete answer cached for 5 minutes. axios.get is stubbed; nothing
 * here reaches the live APIs.
 */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const axios = require('axios');

delete process.env.COINGECKO_API_KEY;
const limiter = require('./rateLimiter');
for (const name of ['coingeckoPublic', 'coinbasePublic']) {
  Object.assign(limiter.RATE_LIMITS[name], { minInterval: 0, maxJitter: 0, burstLimit: 1000 });
}
const { cache } = require('./cache');
const benchmarks = require('./benchmarks');

let routes;
const calls = [];
axios.get = async (url, opts = {}) => {
  calls.push(url);
  const handler = Object.entries(routes).find(([k]) => url.includes(k))?.[1];
  if (!handler) throw new Error(`unexpected ${url}`);
  return handler(url, opts);
};

const fail = (status) => () => { throw Object.assign(new Error(`status ${status}`), { response: { status } }); };
const gecko = (sol, btc) => () => ({ data: { solana: sol, bitcoin: btc } });
const coinbase = (last, open) => () => ({ data: { last: String(last), open: String(open) } });

beforeEach(async () => {
  calls.length = 0;
  routes = {};
  delete process.env.COINGECKO_API_KEY;
  benchmarks._test.reset();
  await cache.delete(benchmarks.CACHE_KEY);
  await cache.delete(benchmarks.LAST_GOOD_KEY);
});

test('a full CoinGecko answer is used as is and Coinbase is not called', async () => {
  routes['api.coingecko.com'] = gecko({ usd: 60, usd_24h_change: -2 }, { usd: 48000, usd_24h_change: -4 });
  const r = await benchmarks.getBenchmarks();
  assert.deepStrictEqual([r.sol.price, r.sol.priceChange24h, r.btc.price, r.btc.priceChange24h], [60, -2, 48000, -4]);
  assert.ok(calls.every(u => !u.includes('coinbase')));
  await benchmarks.getBenchmarks();
  assert.strictEqual(calls.length, 1, 'the second call is served from the cache');
});

test('a CoinGecko 429 falls back to Coinbase 24h stats', async () => {
  routes['api.coingecko.com'] = fail(429);
  routes['SOL-USD'] = coinbase(60, 50);
  routes['BTC-USD'] = coinbase(45000, 50000);
  const r = await benchmarks.getBenchmarks();
  assert.strictEqual(r.sol.price, 60);
  assert.ok(Math.abs(r.sol.priceChange24h - 20) < 1e-9);
  assert.strictEqual(r.btc.price, 45000);
  assert.ok(Math.abs(r.btc.priceChange24h + 10) < 1e-9);
  assert.ok(await cache.get(benchmarks.LAST_GOOD_KEY), 'a complete answer is kept as last good');
});

test('a partial CoinGecko answer is filled from Coinbase for the missing asset only', async () => {
  routes['api.coingecko.com'] = gecko({ usd: 60, usd_24h_change: -2 }, {});
  routes['BTC-USD'] = coinbase(45000, 50000);
  const r = await benchmarks.getBenchmarks();
  assert.strictEqual(r.sol.priceChange24h, -2);
  assert.strictEqual(r.btc.price, 45000);
  assert.ok(!calls.some(u => u.includes('SOL-USD')));
});

test('with every source down the last-good copy is served, and the miss is not cached for 5 minutes', async () => {
  await cache.set(benchmarks.LAST_GOOD_KEY, {
    sol: { price: 55, priceChange24h: 1 }, btc: { price: 47000, priceChange24h: 2 }, updatedAt: 1,
  }, 60000);
  routes['api.coingecko.com'] = fail(429);
  routes['coinbase.com'] = fail(503);
  const r = await benchmarks.getBenchmarks();
  assert.strictEqual(r.sol.price, 55);
  assert.strictEqual(r.btc.priceChange24h, 2);
});

test('with nothing anywhere it answers nulls and caches nothing', async () => {
  routes['api.coingecko.com'] = fail(429);
  routes['coinbase.com'] = fail(503);
  const r = await benchmarks.getBenchmarks();
  assert.strictEqual(r.sol.price, null);
  assert.strictEqual(r.btc.priceChange24h, null);
  assert.strictEqual(await cache.get(benchmarks.CACHE_KEY), undefined);
  routes['api.coingecko.com'] = gecko({ usd: 60, usd_24h_change: -2 }, { usd: 48000, usd_24h_change: -4 });
  assert.strictEqual((await benchmarks.getBenchmarks()).sol.price, 60, 'the next request tries again');
});

test('the Pro API is used when a key is set, and a rejected key falls back to the public API', async () => {
  process.env.COINGECKO_API_KEY = 'k';
  routes['pro-api.coingecko.com'] = fail(401);
  routes['api.coingecko.com'] = gecko({ usd: 60, usd_24h_change: -2 }, { usd: 48000, usd_24h_change: -4 });
  const r = await benchmarks.getBenchmarks({ force: true });
  assert.strictEqual(r.sol.price, 60);
  assert.deepStrictEqual(calls.map(u => new URL(u).host), ['pro-api.coingecko.com', 'api.coingecko.com']);
  calls.length = 0;
  await benchmarks.getBenchmarks({ force: true });
  assert.deepStrictEqual(calls.map(u => new URL(u).host), ['api.coingecko.com'], 'the rejected key is not retried');
});
