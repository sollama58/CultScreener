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
  assert.match(svg, /▼ 4\.50%/);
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

test('the banner strip is drawn across the top when given', () => {
  const svg = renderCardSvg({ name: 'Foo', symbol: 'FOO' }, MINT, { logo: null, hero: 'data:image/jpeg;base64,BBBB' });
  assert.match(svg, /<image x="0" y="0" width="1200" [^>]*href="data:image\/jpeg;base64,BBBB"/);
  const plain = renderCardSvg({ name: 'Foo', symbol: 'FOO' }, MINT, { logo: null, hero: null });
  assert.match(plain, /fill="url\(#heroFallback\)"/);
});

test('tiny prices use the zero-count subscript, not scientific notation', () => {
  const { fmtPrice } = require('./shareCard');
  assert.strictEqual(fmtPrice(0.000062), '$0.0₄62');
  assert.strictEqual(fmtPrice(0.0000004123), '$0.0₆4123');
  assert.strictEqual(fmtPrice(0.00000999999), '$0.0₄1');
  assert.strictEqual(fmtPrice(0.00123), '$0.001230');
  assert.strictEqual(fmtPrice(1.5), '$1.5');
  assert.strictEqual(fmtPrice(0), null);
});

test('a long name is fitted beside the price rather than running under it', () => {
  const svg = renderCardSvg({ name: 'An Extremely Long Token Name For Testing The Layout', symbol: 'LONG', price: 0.00412 }, MINT, null);
  const size = Number(/font-size="(\d+)" font-weight="800" fill="#f6f6f8">An Extremely/.exec(svg)[1]);
  assert.ok(size <= 64 && size >= 38);
  assert.match(svg, />An Extremely[^<]*…</);
});
