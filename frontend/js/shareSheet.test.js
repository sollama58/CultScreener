const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load(hostname = 'holdex.live') {
  const ctx = { window: { location: { hostname } }, API_BASE_URL: 'http://localhost:3000', console };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'shareSheet.js'), 'utf8') + '\nthis.shareSheet = shareSheet;', ctx);
  return ctx.shareSheet;
}

test('share links go to holdex.live/share/<mint>, or the API in local dev', () => {
  assert.strictEqual(load().tokenLink('Abc123'), 'https://holdex.live/share/Abc123');
  assert.strictEqual(load('localhost').tokenLink('Abc123'), 'http://localhost:3000/share/Abc123');
});

test('image file names carry the ticker, what the image is and the date', () => {
  const { filename } = load()._test;
  assert.match(filename('holders', { symbol: '$GIGA' }), /^holdex-giga-holders-\d{8}\.png$/);
  assert.match(filename('card', { name: 'Pepe the Frog' }), /^holdex-pepe-the-frog-card-\d{8}\.png$/);
  // Token metadata is untrusted: nothing but [a-z0-9-] reaches the name
  assert.match(filename('chart', { symbol: '../<x>' }), /^holdex-x-chart-\d{8}\.png$/);
  assert.match(filename('chart', {}), /^holdex-chart-\d{8}\.png$/);
});
