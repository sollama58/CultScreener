/**
 * The read-only diagnostics API: off (404) without a long enough key, 401 on a wrong or missing
 * key, never accepts the key in the query string, refuses every method but GET, and serves the
 * admin panel's numbers to a caller with the key.
 */
const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const express = require('express');

const db = require('../services/database');
const heliusCredits = require('../services/heliusCredits');
const saved = { getAdminStats: db.getAdminStats, getUsage: heliusCredits.getUsage };
const savedKey = process.env.DIAGNOSTICS_API_KEY;
const KEY = 'k'.repeat(40);

const router = require('./diagnostics');
const app = express();
app.use('/api/diagnostics', router);
const server = app.listen(0);
const url = (p) => `http://127.0.0.1:${server.address().port}/api/diagnostics${p}`;

beforeEach(() => {
  process.env.DIAGNOSTICS_API_KEY = KEY;
  db.getAdminStats = async () => ({ tokens: 7 });
  heliusCredits.getUsage = async ({ fresh } = {}) => ({ today: { credits: 1234 }, fresh });
});

after(() => {
  Object.assign(db, { getAdminStats: saved.getAdminStats });
  heliusCredits.getUsage = saved.getUsage;
  if (savedKey === undefined) delete process.env.DIAGNOSTICS_API_KEY; else process.env.DIAGNOSTICS_API_KEY = savedKey;
  server.close();
});

test('answers 404 when no key is configured', async () => {
  delete process.env.DIAGNOSTICS_API_KEY;
  const res = await fetch(url('/helius-credits'), { headers: { Authorization: `Bearer ${KEY}` } });
  assert.strictEqual(res.status, 404);
});

test('answers 404 when the configured key is too short to be safe', async () => {
  process.env.DIAGNOSTICS_API_KEY = 'short';
  const res = await fetch(url('/helius-credits'), { headers: { Authorization: 'Bearer short' } });
  assert.strictEqual(res.status, 404);
});

test('refuses a missing or wrong key, and a key in the query string', async () => {
  assert.strictEqual((await fetch(url('/helius-credits'))).status, 401);
  const wrong = await fetch(url('/helius-credits'), { headers: { Authorization: `Bearer ${'x'.repeat(40)}` } });
  assert.strictEqual(wrong.status, 401);
  assert.strictEqual((await fetch(url(`/helius-credits?key=${KEY}`))).status, 401);
});

test('serves Helius credits with a Bearer key, passing ?fresh through', async () => {
  const res = await fetch(url('/helius-credits?fresh=true'), { headers: { Authorization: `Bearer ${KEY}` } });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.headers.get('cache-control'), 'no-store');
  assert.deepStrictEqual(await res.json(), { today: { credits: 1234 }, fresh: true });
});

test('accepts the X-Diagnostics-Key header too', async () => {
  const res = await fetch(url('/stats'), { headers: { 'X-Diagnostics-Key': KEY } });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { tokens: 7 });
});

test('is read-only: other methods get 405 even with the key', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const res = await fetch(url('/helius-credits'), { method, headers: { Authorization: `Bearer ${KEY}` } });
    assert.strictEqual(res.status, 405, method);
    assert.strictEqual(res.headers.get('allow'), 'GET, HEAD');
  }
});

test('the index lists every endpoint', async () => {
  const res = await fetch(url('/'), { headers: { Authorization: `Bearer ${KEY}` } });
  const body = await res.json();
  assert.strictEqual(body.readOnly, true);
  for (const p of ['helius-credits', 'health', 'stats', 'new-pairs', 'king-of-pill']) {
    assert.ok(body.endpoints[`/api/diagnostics/${p}`], p);
  }
});
