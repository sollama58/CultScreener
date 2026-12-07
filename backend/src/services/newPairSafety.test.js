/**
 * New Pairs safety cuts: each reason, its order, and the complete-name rule.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { unlistedReason, normalizeName, DEFAULT_BLOCKED_NAMES } = require('./newPairSafety');

const blocked = new Set(DEFAULT_BLOCKED_NAMES.map(normalizeName));
const clean = { mintAuthorityDisabled: true, freezeAuthorityDisabled: true };
const reason = (t) => unlistedReason({ name: 'Fine Coin', market: { audit: clean }, sample: null, ...t }, blocked);

test('a clean token with or without a sample is listed', () => {
  assert.strictEqual(reason({}), null);
  assert.strictEqual(reason({ sample: { top10: 22, equalBags: false } }), null);
  assert.strictEqual(reason({ market: null }), null, 'no audit read is not a reason');
});

test('blocked names: whole name only, case and spacing ignored', () => {
  assert.strictEqual(reason({ name: 'GOTF' }), 'blocked_name');
  assert.strictEqual(reason({ name: 'NATIONAL OIL FUND ' }), 'blocked_name');
  assert.strictEqual(reason({ name: 'United  States Oil Fund' }), 'blocked_name');
  assert.strictEqual(reason({ name: 'United States Oil Venutres' }), 'blocked_name', 'spelled as the owner gave it');
  assert.strictEqual(reason({ name: 'National Oil Fund 2' }), null);
  assert.strictEqual(reason({ name: 'UBF Cat' }), null);
  assert.strictEqual(reason({ name: 'G0TF' }), null, 'a lookalike is not a complete match');
  assert.strictEqual(reason({ name: null }), null);
});

test('authorities, then name, then Jupiter, then holders', () => {
  assert.strictEqual(reason({ name: 'GOTF', market: { audit: { mintAuthorityDisabled: false } } }), 'authority_enabled');
  assert.strictEqual(reason({ name: 'GOTF', market: { audit: { ...clean, isSus: true } } }), 'blocked_name');
  assert.strictEqual(reason({ market: { audit: { ...clean, isSus: true } }, sample: { top10: 0.5 } }), 'jupiter_suspicious');
});

test('holder cuts: 40% or more is concentrated; a near-empty top ten is fake', () => {
  assert.strictEqual(reason({ sample: { top10: 40 } }), 'concentrated');
  assert.strictEqual(reason({ sample: { top10: 39.9 } }), null);
  assert.strictEqual(reason({ sample: { top10: 0.49 } }), 'fake_holders');
  assert.strictEqual(reason({ sample: { top10: 1.99 } }), 'fake_holders');
  assert.strictEqual(reason({ sample: { top10: 3.2, equalBags: true } }), 'fake_holders');
  assert.strictEqual(reason({ sample: { top10: 3.8, equalBags: false } }), null, 'the lowest real token seen on 2026-12-07');
  assert.strictEqual(reason({ sample: { top10: 5, equalBags: true } }), null);
  assert.strictEqual(reason({ sample: { top10: null } }), null);
});
