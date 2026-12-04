/**
 * The token's link-preview card (routes/share.js): an SVG drawn here, rasterised to PNG with
 * sharp, carrying the token's own logo, name, ticker and stats.
 *
 * Why PNG: until 2026-12 the card was served as SVG, which X, Discord, Telegram, iMessage and
 * Facebook all refuse as an og:image, and twitter:image pointed at the site banner. Every token
 * link therefore unfurled as the HolDEX/ASDFASDFA banner (or no image) instead of the token.
 */
const path = require('path');
const axios = require('axios');
const { agentsFor, isBlockedHostLiteral } = require('./safeFetchAgent');
const { normalizeLogoUri, sniffImageType, ipfsContentPath, imageSourceFallbacks } = require('./tokenImage');

// librsvg finds fonts through fontconfig, and Render's Node image is not guaranteed to have any:
// without one every word on the card renders as nothing. The bundled config adds Inter and still
// includes the system's. Set before sharp first draws text, which is when fontconfig reads it.
if (!process.env.FONTCONFIG_FILE) {
  process.env.FONTCONFIG_FILE = path.join(__dirname, '..', '..', 'assets', 'fonts', 'fonts.conf');
}

let sharp = null;
try {
  sharp = require('sharp');
} catch {
  console.warn('[ShareCard] sharp unavailable - share cards are served as SVG');
}

const WIDTH = 1200;
const HEIGHT = 630;
const LOGO_SIZE = 240;
const LOGO_MAX_BYTES = 3 * 1024 * 1024;
const LOGO_TIMEOUT_MS = 4000;
const FONT = "Inter,'DejaVu Sans',sans-serif";

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Token metadata is untrusted text. Control characters are dropped (some are invalid in XML and
 * make librsvg refuse the whole card), and so are emoji, which no bundled font has and would
 * render as empty boxes.
 */
function cleanText(str) {
  if (!str) return '';
  return String(str)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufffe\uffff]/g, '')
    .replace(/\p{Extended_Pictographic}|\ufe0f|\u200d/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Cut to `max` characters before escaping, so the cut never lands inside an entity. */
function clip(str, max) {
  const chars = Array.from(str);
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : str;
}

function fmtPrice(price) {
  if (!price) return null;
  if (price >= 1) return '$' + price.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (price >= 0.01) return '$' + price.toFixed(4);
  if (price >= 0.0001) return '$' + price.toFixed(6);
  return '$' + price.toExponential(2);
}

function fmtUsd(value) {
  if (!value) return null;
  if (value >= 1e9) return '$' + (value / 1e9).toFixed(2) + 'B';
  if (value >= 1e6) return '$' + (value / 1e6).toFixed(2) + 'M';
  if (value >= 1e3) return '$' + (value / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(value);
}

function fmtCount(n) {
  if (!n) return null;
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e5) return Math.round(n / 1e3) + 'K';
  return Math.round(n).toLocaleString('en-US');
}

/**
 * The card as an SVG string.
 * token: { name, symbol, price, marketCap, priceChange24h, conviction, holders } (any may be null)
 * logo: a data: URI of the round logo, or null for a lettered placeholder
 */
function renderCardSvg(token, mint, logo) {
  const t = token || {};
  const name = cleanText(t.name) || cleanText(t.symbol) || 'Unknown Token';
  const symbol = cleanText(t.symbol);
  const price = fmtPrice(t.price) || '--';
  const mcap = fmtUsd(t.marketCap) || '--';
  const holders = fmtCount(t.holders) || '--';
  const change = Number.isFinite(t.priceChange24h) ? t.priceChange24h : null;
  const conviction = Number.isFinite(t.conviction) ? Math.min(100, Math.max(0, Math.round(t.conviction))) : null;

  // The name gets the space right of the logo (about 800px). Inter Bold averages ~0.58em a
  // character, so long names step the size down before they are cut.
  const nameChars = Array.from(name).length;
  const nameSize = nameChars <= 14 ? 76 : Math.max(44, Math.floor(76 * 14 / Math.min(nameChars, 24)));
  const nameText = esc(clip(name, 24));
  const tickerText = symbol ? esc('$' + clip(symbol, 14)) : '';
  const mintShort = esc(mint.slice(0, 6) + '…' + mint.slice(-6));

  const changeText = change === null ? '' : `${change >= 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(2)}% 24h`;
  const changeColor = change === null ? '#8a8a94' : change >= 0 ? '#22c55e' : '#ef4444';
  const convColor = conviction === null ? '#8a8a94' : conviction >= 50 ? '#ff5722' : conviction >= 20 ? '#ff9100' : '#c8c8d0';

  const initial = esc(Array.from(symbol || name)[0]?.toUpperCase() || '?');
  const logoCx = 172;
  const logoCy = 214;
  const logoR = LOGO_SIZE / 2;
  const logoMarkup = logo
    ? `<image x="${logoCx - logoR}" y="${logoCy - logoR}" width="${LOGO_SIZE}" height="${LOGO_SIZE}" href="${esc(logo)}"/>`
    : `<circle cx="${logoCx}" cy="${logoCy}" r="${logoR}" fill="#1c1d22"/>
  <text x="${logoCx}" y="${logoCy + 38}" font-family="${FONT}" font-size="110" font-weight="800" fill="#ff5722" text-anchor="middle">${initial}</text>`;

  // Four stat tiles across the lower half. A value fits about 10 characters at 40px in a tile.
  const valueSize = (v) => (v.length <= 10 ? 40 : Math.max(26, Math.floor(400 / v.length)));
  const tileW = 260;
  const tileGap = 20;
  const tileY = 382;
  const tileH = 150;
  const tile = (i, label, value, valueColor, extra = '') => {
    const x = 52 + i * (tileW + tileGap);
    return `<g>
    <rect x="${x}" y="${tileY}" width="${tileW}" height="${tileH}" rx="18" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.07)"/>
    <text x="${x + 24}" y="${tileY + 42}" font-family="${FONT}" font-size="19" font-weight="600" fill="#8a8a94" letter-spacing="1.5">${label}</text>
    <text x="${x + 24}" y="${tileY + 94}" font-family="${FONT}" font-size="${valueSize(value)}" font-weight="800" fill="${valueColor}">${esc(value)}</text>
    ${extra}
  </g>`;
  };
  const priceExtra = changeText
    ? `<text x="${52 + 24}" y="${tileY + 130}" font-family="${FONT}" font-size="21" font-weight="700" fill="${changeColor}">${esc(changeText)}</text>`
    : '';
  const convX = 52 + 3 * (tileW + tileGap) + 24;
  const convBar = conviction === null ? '' : `<rect x="${convX}" y="${tileY + 115}" width="212" height="10" rx="5" fill="rgba(255,255,255,0.08)"/>
    <rect x="${convX}" y="${tileY + 115}" width="${Math.max(4, Math.round(212 * conviction / 100))}" height="10" rx="5" fill="${convColor}"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b0b0e"/>
      <stop offset="100%" stop-color="#121317"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.14" cy="0.34" r="0.5">
      <stop offset="0%" stop-color="#ff5722" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#ff5722" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#glow)"/>

  ${logoMarkup}
  <circle cx="${logoCx}" cy="${logoCy}" r="${logoR + 3}" fill="none" stroke="#ff5722" stroke-width="6"/>

  <text x="332" y="${tickerText ? 196 : 226}" font-family="${FONT}" font-size="${nameSize}" font-weight="800" fill="#f4f4f6">${nameText}</text>
  ${tickerText ? `<text x="334" y="258" font-family="${FONT}" font-size="40" font-weight="700" fill="#ff5722">${tickerText}</text>` : ''}
  <text x="334" y="${tickerText ? 304 : 278}" font-family="${FONT}" font-size="22" font-weight="500" fill="#6b6b74">${mintShort}</text>

  ${tile(0, 'PRICE', price, '#f4f4f6', priceExtra)}
  ${tile(1, 'MARKET CAP', mcap, '#f4f4f6')}
  ${tile(2, 'HOLDERS', holders, '#f4f4f6')}
  ${tile(3, 'DIAMOND HANDS', conviction === null ? '--' : conviction + '%', convColor, convBar)}

  <text x="52" y="590" font-family="${FONT}" font-size="26" font-weight="800" fill="#f4f4f6">Hol<tspan fill="#ff5722">DEX</tspan></text>
  <text x="${WIDTH - 52}" y="590" font-family="${FONT}" font-size="22" font-weight="600" fill="#6b6b74" text-anchor="end">Holder analytics · holdex.live</text>
  <rect x="0" y="${HEIGHT - 6}" width="${WIDTH}" height="6" fill="#ff5722" opacity="0.7"/>
</svg>`;
}

async function fetchImage(target, signal) {
  const response = await axios.get(target, {
    responseType: 'arraybuffer',
    timeout: LOGO_TIMEOUT_MS,
    signal,
    maxContentLength: LOGO_MAX_BYTES,
    maxBodyLength: LOGO_MAX_BYTES,
    ...agentsFor(),
    maxRedirects: 3,
    headers: {
      // As in the image proxy: Cloudflare-fronted hosts answer a bot UA with a challenge page
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
      'Accept': 'image/webp,image/png,image/jpeg,image/*'
    }
  });
  const body = Buffer.from(response.data);
  const type = sniffImageType(body);
  // SVG logos are not rasterised: an untrusted SVG is a document, and this one would be drawn
  // server-side. They get the lettered placeholder instead.
  if (!type || type === 'image/svg+xml') throw new Error('not a raster image');
  return body;
}

/**
 * The token's logo as a round PNG data: URI, or null when it is missing or cannot be fetched in
 * time (the card then shows a lettered placeholder rather than failing).
 */
async function fetchLogoDataUri(logoUri) {
  if (!sharp) return null;
  const url = normalizeLogoUri(logoUri);
  if (!url) return null;
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'https:' || isBlockedHostLiteral(parsed.hostname)) return null;

  const controller = new AbortController();
  const fallbacks = imageSourceFallbacks(url);
  let bytes;
  try {
    if (ipfsContentPath(url)) {
      bytes = await Promise.any([url, ...fallbacks].map((t) => fetchImage(t, controller.signal)));
    } else {
      bytes = await fetchImage(url, controller.signal)
        .catch(() => Promise.any(fallbacks.map((t) => fetchImage(t, controller.signal))));
    }
  } catch {
    return null;
  } finally {
    controller.abort();
  }

  try {
    const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${LOGO_SIZE}" height="${LOGO_SIZE}"><circle cx="${LOGO_SIZE / 2}" cy="${LOGO_SIZE / 2}" r="${LOGO_SIZE / 2}" fill="#fff"/></svg>`);
    const round = await sharp(bytes, { limitInputPixels: 4096 * 4096 })
      .rotate()
      .resize(LOGO_SIZE, LOGO_SIZE, { fit: 'cover' })
      .ensureAlpha()
      .composite([{ input: mask, blend: 'dest-in' }])
      .png()
      .toBuffer();
    return 'data:image/png;base64,' + round.toString('base64');
  } catch {
    return null;
  }
}

/** The card as PNG bytes, or null when sharp is unavailable (callers then serve the SVG). */
async function renderCardPng(token, mint) {
  if (!sharp) return null;
  const logo = token?.logoUri ? await fetchLogoDataUri(token.logoUri) : null;
  const svg = renderCardSvg(token, mint, logo);
  return sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: false }).toBuffer();
}

module.exports = { renderCardSvg, renderCardPng, fetchLogoDataUri, cleanText, fmtPrice, fmtUsd, isAvailable: () => Boolean(sharp) };
