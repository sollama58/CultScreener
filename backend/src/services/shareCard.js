/**
 * The token's link-preview card (routes/share.js): an SVG drawn here, rasterised to PNG with
 * sharp, carrying the token's own logo, name, ticker and stats.
 *
 * Layout (2026-12-06 redesign): the token's banner across the top (its logo, blurred, when it
 * has no banner), the round logo overlapping its lower edge, name, ticker and price beside it,
 * and market cap, holders and diamond hands along the bottom.
 *
 * Why a raster image: until 2026-12 the card was served as SVG, which X, Discord, Telegram, iMessage and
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
const LOGO_SIZE = 208;
const HERO_H = 330;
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

const SUBSCRIPT = '₀₁₂₃₄₅₆₇₈₉';

/**
 * Memecoin prices as traders write them: $0.0₄62 for 0.000062 (four zeros after the point),
 * rather than the $6.20e-5 the card showed before.
 */
function fmtPrice(price) {
  if (!price || !Number.isFinite(price) || price <= 0) return null;
  if (price >= 1000) return '$' + price.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (price >= 1) return '$' + price.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (price >= 0.01) return '$' + price.toFixed(4);
  if (price >= 0.0001) return '$' + price.toFixed(6);
  let zeros = Math.floor(-Math.log10(price));
  let mant = Math.round(price * Math.pow(10, zeros + 4)); // four significant digits
  if (mant >= 10000) { zeros -= 1; mant = Math.round(mant / 10); } // 0.00000999999 rounds up a place
  const digits = String(mant).slice(0, 4).replace(/0+$/, '') || '0';
  const sub = String(zeros).split('').map(d => SUBSCRIPT[Number(d)]).join('');
  return `$0.0${sub}${digits}`;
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

// A token this young (a month and a week) with diamond hands this low is shown as an Emerging Cult
// instead of its percentage (2026-12-13, owner's call). Diamond hands is the share of holders who
// have held for a month or more, so a token under 30 days old reads 0% by construction and one just
// past it reads a few percent: the number says the token is new, not that nobody holds it.
const EMERGING_MAX_AGE_DAYS = 37;
const EMERGING_MAX_CONVICTION = 10;
const DAY_MS = 86400000;

/**
 * Whether the card and description say Emerging Cult rather than the diamond hands percentage.
 * token: { pairCreatedAt, conviction }. A token of unknown age keeps its percentage.
 */
function isEmergingCult(token, now = Date.now()) {
  const raw = token?.pairCreatedAt;
  if (raw === null || raw === undefined || raw === '') return false;
  const created = raw instanceof Date ? raw.getTime() : typeof raw === 'number' ? raw : Date.parse(raw);
  if (!Number.isFinite(created) || created <= 0) return false;
  const ageDays = (now - created) / DAY_MS;
  if (ageDays < 0 || ageDays >= EMERGING_MAX_AGE_DAYS) return false;
  const conviction = Number.isFinite(token.conviction) ? token.conviction : null;
  return conviction === null || conviction < EMERGING_MAX_CONVICTION;
}

// Rough advance widths for Inter at 1px, for fitting text: no layout engine runs before librsvg.
function textWidth(str, size, weight = 800) {
  let w = 0;
  for (const ch of str) {
    if (/[ilI.,:;'|!]/.test(ch)) w += 0.3;
    else if (/[mwMW@%]/.test(ch)) w += 0.88;
    else if (/[A-Z0-9$]/.test(ch)) w += 0.68;
    else if (ch === ' ') w += 0.27;
    else w += 0.58;
  }
  return w * size * (weight >= 700 ? 1.04 : 1);
}

/**
 * The card as an SVG string.
 * token: { name, symbol, price, marketCap, priceChange24h, conviction, holders, pairCreatedAt }
 *   (any may be null)
 * images: { logo, hero } data: URIs (the round logo; the 1200xHERO_H strip across the top),
 *   either may be null. A string is taken as the logo, as before.
 */
function renderCardSvg(token, mint, images) {
  const img = typeof images === 'string' ? { logo: images } : (images || {});
  const t = token || {};
  const name = cleanText(t.name) || cleanText(t.symbol) || 'Unknown Token';
  const symbol = cleanText(t.symbol);
  const price = fmtPrice(t.price);
  const mcap = fmtUsd(t.marketCap) || '--';
  const holders = fmtCount(t.holders) || '--';
  const change = Number.isFinite(t.priceChange24h) ? t.priceChange24h : null;
  const emerging = isEmergingCult(t);
  const conviction = !emerging && Number.isFinite(t.conviction) ? Math.min(100, Math.max(0, Math.round(t.conviction))) : null;

  const changeText = change === null ? '' : `${change >= 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(2)}%`;
  const up = change !== null && change >= 0;
  const changeColor = change === null ? '#8a8a94' : up ? '#22c55e' : '#ef4444';
  const convColor = conviction === null ? '#8a8a94' : conviction >= 50 ? '#ff5722' : conviction >= 20 ? '#ff9100' : '#c8c8d0';

  // Price block, right-aligned under the hero
  const R = WIDTH - 56;
  const priceSize = 54;
  const priceW = price ? textWidth(price, priceSize) : 0;
  const changeW = changeText ? textWidth(changeText, 22, 700) + 32 : 0;

  // Name: fits between the logo and the price block, stepping down in size, then cut
  const nameX = 292;
  const nameRoom = (price ? R - Math.max(priceW, changeW) - 40 : R) - nameX;
  let nameSize = 64;
  let nameStr = name;
  while (nameSize > 38 && textWidth(nameStr, nameSize) > nameRoom) nameSize -= 2;
  while (Array.from(nameStr).length > 4 && textWidth(nameStr, nameSize) > nameRoom) {
    nameStr = Array.from(nameStr).slice(0, -2).join('').trimEnd() + '…';
  }
  const tickerStr = symbol ? '$' + clip(symbol, 16) : '';
  const tickerW = tickerStr ? textWidth(tickerStr, 26, 700) + 36 : 0;
  const mintShort = mint.slice(0, 4) + '…' + mint.slice(-4);

  const logoCx = 164;
  const logoCy = HERO_H;
  const logoR = LOGO_SIZE / 2;
  const initial = esc(Array.from(symbol || name)[0]?.toUpperCase() || '?');
  const logoMarkup = img.logo
    ? `<image x="${logoCx - logoR}" y="${logoCy - logoR}" width="${LOGO_SIZE}" height="${LOGO_SIZE}" href="${esc(img.logo)}"/>`
    : `<circle cx="${logoCx}" cy="${logoCy}" r="${logoR}" fill="url(#ph)"/>
  <text x="${logoCx}" y="${logoCy + 34}" font-family="${FONT}" font-size="96" font-weight="800" fill="#ffffff" text-anchor="middle">${initial}</text>`;

  const heroMarkup = img.hero
    ? `<image x="0" y="0" width="${WIDTH}" height="${HERO_H}" preserveAspectRatio="xMidYMid slice" href="${esc(img.hero)}"/>`
    : `<rect width="${WIDTH}" height="${HERO_H}" fill="url(#heroFallback)"/>
  <rect width="${WIDTH}" height="${HERO_H}" fill="url(#heroGlow)"/>`;

  // Bottom stats: three columns under a hairline
  const statY = 548;
  const col = (x, label, value, color, size = 40) => `<text x="${x}" y="${statY - 38}" font-family="${FONT}" font-size="17" font-weight="700" fill="#7a7a84" letter-spacing="2">${label}</text>
  <text x="${x}" y="${statY + 10}" font-family="${FONT}" font-size="${size}" font-weight="800" fill="${color}">${esc(value)}</text>`;
  const convValue = emerging ? 'Emerging Cult' : conviction === null ? '--' : conviction + '%';
  // 40px "Emerging Cult" runs past the card's right margin; 32px fits the column
  const convBarX = 846 + textWidth(convValue, 40) + 22;
  const convBarW = Math.max(0, R - convBarX);
  const convBar = conviction === null || convBarW < 60 ? '' : `<rect x="${convBarX}" y="${statY - 12}" width="${convBarW}" height="12" rx="6" fill="rgba(255,255,255,0.08)"/>
  <rect x="${convBarX}" y="${statY - 12}" width="${Math.max(12, Math.round(convBarW * conviction / 100))}" height="12" rx="6" fill="${convColor}"/>`;

  const brandW = 150;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#101014"/>
      <stop offset="100%" stop-color="#0a0a0d"/>
    </linearGradient>
    <linearGradient id="heroFade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0b0b0e" stop-opacity="0.05"/>
      <stop offset="55%" stop-color="#0b0b0e" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="#0e0e12" stop-opacity="1"/>
    </linearGradient>
    <linearGradient id="heroFallback" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#2a1208"/>
      <stop offset="100%" stop-color="#0e0e12"/>
    </linearGradient>
    <radialGradient id="heroGlow" cx="0.2" cy="0.1" r="0.8">
      <stop offset="0%" stop-color="#ff5722" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#ff5722" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ph" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ff7a45"/>
      <stop offset="100%" stop-color="#c2410c"/>
    </linearGradient>
  </defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>

  ${heroMarkup}
  <rect width="${WIDTH}" height="${HERO_H + 2}" fill="url(#heroFade)"/>

  <rect x="${WIDTH - 36 - brandW}" y="30" width="${brandW}" height="46" rx="23" fill="rgba(10,10,13,0.72)" stroke="rgba(255,255,255,0.14)"/>
  <text x="${WIDTH - 36 - brandW / 2}" y="61" font-family="${FONT}" font-size="22" font-weight="800" fill="#f4f4f6" text-anchor="middle">Hol<tspan fill="#ff5722">DEX</tspan></text>

  <circle cx="${logoCx}" cy="${logoCy}" r="${logoR + 9}" fill="#0e0e12"/>
  ${logoMarkup}
  <circle cx="${logoCx}" cy="${logoCy}" r="${logoR + 2}" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="3"/>

  <text x="${nameX}" y="${tickerStr ? 392 : 410}" font-family="${FONT}" font-size="${nameSize}" font-weight="800" fill="#f6f6f8">${esc(nameStr)}</text>
  ${tickerStr ? `<rect x="${nameX}" y="414" width="${tickerW}" height="42" rx="21" fill="rgba(255,87,34,0.14)" stroke="rgba(255,87,34,0.45)"/>
  <text x="${nameX + 18}" y="443" font-family="${FONT}" font-size="26" font-weight="700" fill="#ff7a45">${esc(tickerStr)}</text>` : ''}
  <text x="${nameX + (tickerStr ? tickerW + 16 : 0)}" y="443" font-family="${FONT}" font-size="20" font-weight="500" fill="#62626c">${esc(mintShort)}</text>

  ${price ? `<text x="${R}" y="392" font-family="${FONT}" font-size="${priceSize}" font-weight="800" fill="#f6f6f8" text-anchor="end">${esc(price)}</text>` : ''}
  ${changeText ? `<rect x="${R - changeW}" y="414" width="${changeW}" height="42" rx="21" fill="${up ? 'rgba(34,197,94,0.14)' : 'rgba(239,68,68,0.14)'}"/>
  <text x="${R - changeW / 2}" y="443" font-family="${FONT}" font-size="22" font-weight="700" fill="${changeColor}" text-anchor="middle">${esc(changeText)}</text>` : ''}

  <line x1="56" y1="486" x2="${R}" y2="486" stroke="rgba(255,255,255,0.08)" stroke-width="2"/>
  ${col(56, 'MARKET CAP', mcap, '#f6f6f8')}
  ${col(450, 'HOLDERS', holders, '#f6f6f8')}
  ${col(846, 'DIAMOND HANDS', convValue, emerging ? '#ff7a45' : convColor, emerging ? 32 : 40)}
  ${convBar}

  <rect x="0" y="${HEIGHT - 8}" width="${WIDTH}" height="8" fill="#ff5722"/>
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
  // SVG images are not rasterised: an untrusted SVG is a document, and this one would be drawn
  // server-side. They count as missing.
  if (!type || type === 'image/svg+xml') throw new Error('not a raster image');
  return body;
}

/**
 * An image's bytes, with the image proxy's guards (https only, no private hosts, safe agents,
 * IPFS gateway fallbacks, a byte cap and a short timeout), or null.
 */
async function fetchImageBytes(rawUrl) {
  const url = normalizeLogoUri(rawUrl);
  if (!url) return null;
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'https:' || isBlockedHostLiteral(parsed.hostname)) return null;

  const controller = new AbortController();
  const fallbacks = imageSourceFallbacks(url);
  try {
    if (ipfsContentPath(url)) {
      return await Promise.any([url, ...fallbacks].map((t) => fetchImage(t, controller.signal)));
    }
    return await fetchImage(url, controller.signal)
      .catch(() => Promise.any(fallbacks.map((t) => fetchImage(t, controller.signal))));
  } catch {
    return null;
  } finally {
    controller.abort();
  }
}

/** The logo as a round PNG data: URI, or null (the card then shows a lettered placeholder). */
async function roundLogo(bytes) {
  if (!sharp || !bytes) return null;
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

/**
 * The strip across the top as a JPEG data: URI: the banner cropped to fit, or (blur) the logo
 * stretched across and blurred into a backdrop in the token's own colours.
 */
async function heroStrip(bytes, { blur = false } = {}) {
  if (!sharp || !bytes) return null;
  try {
    let img = sharp(bytes, { limitInputPixels: 4096 * 4096 })
      .rotate()
      .resize(WIDTH, HERO_H, { fit: 'cover', position: blur ? 'centre' : 'attention' });
    if (blur) img = img.blur(28).modulate({ brightness: 0.7, saturation: 1.2 });
    const out = await img.flatten({ background: '#0e0e12' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
    return 'data:image/jpeg;base64,' + out.toString('base64');
  } catch {
    return null;
  }
}

/** Kept for callers that want only the round logo. */
async function fetchLogoDataUri(logoUri) {
  return roundLogo(await fetchImageBytes(logoUri));
}

/**
 * The card as JPEG bytes, or null when sharp is unavailable (callers then serve the SVG).
 * JPEG, not PNG: with a photo banner across the top a PNG card was 700-900 KB, slow for
 * unfurlers that give up after a few seconds; at quality 88 the JPEG is about a fifth of that.
 */
async function renderCardImage(token, mint) {
  if (!sharp) return null;
  const [logoBytes, bannerBytes] = await Promise.all([
    token?.logoUri ? fetchImageBytes(token.logoUri) : null,
    token?.bannerUrl ? fetchImageBytes(token.bannerUrl) : null
  ]);
  const [logo, hero] = await Promise.all([
    roundLogo(logoBytes),
    bannerBytes ? heroStrip(bannerBytes) : heroStrip(logoBytes, { blur: true })
  ]);
  const svg = renderCardSvg(token, mint, { logo, hero });
  return sharp(Buffer.from(svg)).flatten({ background: '#0a0a0d' }).jpeg({ quality: 88, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer();
}

module.exports = { renderCardSvg, isEmergingCult, EMERGING_MAX_AGE_DAYS, EMERGING_MAX_CONVICTION, renderCardImage, fetchLogoDataUri, cleanText, fmtPrice, fmtUsd, isAvailable: () => Boolean(sharp) };
