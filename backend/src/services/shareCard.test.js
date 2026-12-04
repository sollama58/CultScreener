/**
 * The link-preview card's SVG: untrusted token text is escaped and cleaned, and the card carries
 * the token's own name, ticker and stats.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { renderCardSvg, cleanText } = require('./shareCard');

const MINT = 'Foo1111111111111111111111111111111111111111';

test('the card names the token and its ticker, with its stats', () => {
  const svg = renderCardSvg({ name: 'Foo', symbol: 'FOO', price: 0.00123, marketCap: 1230000, priceChange24h: -4.5, conviction: 62.4, holders: 1500 }, MINT, null);
  assert.match(svg, />Foo</);
  assert.match(svg, />\$FOO</);
  assert.match(svg, />\$0\.001230</);
  assert.match(svg, />\$1\.23M</);
  assert.match(svg, />1,500</);
  assert.match(svg, />62%</);
  assert.match(svg, /4\.50% 24h/);
  assert.doesNotMatch(svg, /ASDFASDFA/);
});

test('the logo is embedded when given, a lettered placeholder otherwise', () => {
  const withLogo = renderCardSvg({ name: 'Foo', symbol: 'FOO' }, MINT, 'data:image/png;base64,AAAA');
  assert.match(withLogo, /<image [^>]*href="data:image\/png;base64,AAAA"/);
  const without = renderCardSvg({ name: 'Foo', symbol: 'FOO' }, MINT, null);
  assert.doesNotMatch(without, /<image /);
  assert.match(without, />F<\/text>/);
});

test('untrusted names are escaped, cut before escaping, and lose control characters and emoji', () => {
  const svg = renderCardSvg({ name: 'ABCDEFGHIJKLMNOPQRSTUV & <script>', symbol: 'X\u0007Y🚀' }, MINT, null);
  assert.doesNotMatch(svg, /<script/);
  assert.doesNotMatch(svg, /&(?!(amp|lt|gt|quot);)/);
  assert.doesNotMatch(svg, /[\u0000-\u0008]/);
  assert.match(svg, />\$XY</);
  assert.strictEqual(cleanText(' a​ b 🚀 '), 'a b');
});

test('a token with no data still renders', () => {
  const svg = renderCardSvg(null, MINT, null);
  assert.match(svg, /Unknown Token/);
  assert.match(svg, /^<svg /);
});
