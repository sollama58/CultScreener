const express = require('express');
const router = express.Router();
const db = require('../services/database');
// The app's wrapper keys on clientKey (IPv6 cut to its /64), so one subscriber can't rotate
// addresses for a fresh budget
const { rateLimit } = require('../middleware/rateLimit');
const { cache } = require('../services/cache');
const holderCounts = require('../services/holderCounts');
const { asyncHandler } = require('../middleware/validation');
const shareCard = require('../services/shareCard');

// /share is mounted outside the /api limiters and reads Postgres on every cache miss, so it gets
// its own per-IP budget. Generous enough for a link unfurler fetching the page and its og-image.
router.use(rateLimit({
  windowMs: 60000,
  max: 120,
  message: 'Too many requests.',
  standardHeaders: true,
  legacyHeaders: false
}));

// The public site, for the redirect, og:url and canonical. Fixed rather than read from
// CORS_ORIGIN: production's CORS_ORIGIN first sent people to the onrender.com address, and then
// (2026-12-05) to the old cultscreener.com domain, which it still lists for CORS. Every share
// link, its preview's og:url and the click-through must land on holdex.live.
const SITE_URL = 'https://holdex.live';

// Where crawlers fetch the card image. The API's own host rather than holdex.live/share/...:
// the image is fetched directly by the unfurlers, and this host is the one that always answers.
const API_PUBLIC_URL = 'https://cultscreener-api.onrender.com';

// Solana address format
const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Escape HTML entities to prevent XSS in injected meta tags
 */
function esc(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Numeric value or null. Postgres DECIMAL columns arrive as strings ('0.00123').
 */
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const fmtPrice = shareCard.fmtPrice;
const fmtMcap = shareCard.fmtUsd;

/**
 * Token fields for the share page and card. The Postgres row is the base (it carries the
 * conviction score); the token detail (`token:`) or home-table (`batch:`) cache entry, when
 * present, overlays fresher market data. Both cache entries are setWithTimestamp wrappers, so
 * they are read with getWithMeta, which unwraps them.
 */
async function loadToken(mint) {
  let row = null;
  let live = null;
  try {
    const [detail, batch, dbRow] = await Promise.all([
      cache.getWithMeta(`token:${mint}`).catch(() => undefined),
      cache.getWithMeta(`batch:${mint}`).catch(() => undefined),
      db.getToken(mint).catch(() => null)
    ]);
    row = dbRow || null;
    live = detail?.value || batch?.value || null;
  } catch (_) {}
  if (!row && !live) return null;
  const r = row || {};
  const c = live || {};
  const livePrice = num(c.price);
  return {
    name: r.name || c.name || null,
    symbol: r.symbol || c.symbol || null,
    price: livePrice > 0 ? livePrice : num(r.price),
    marketCap: num(c.marketCap) || num(r.market_cap),
    priceChange24h: num(c.priceChange24h) ?? num(r.price_change_24h),
    conviction: num(r.conviction_1m),
    pairCreatedAt: r.pair_created_at || c.pairCreatedAt || null,
    holders: num(c.holders) || null,
    logoUri: r.logo_uri || c.logoUri || c.logoURI || null,
    bannerUrl: c.bannerUrl || null
  };
}

/**
 * GET /share/:mint
 * Serves a minimal HTML page with dynamic OG meta tags for social media crawlers.
 * Browsers get redirected to the real token page on the frontend.
 */
router.get('/:mint', asyncHandler(async (req, res) => {
  const { mint } = req.params;

  if (!MINT_RE.test(mint)) {
    return res.redirect(302, SITE_URL);
  }

  const token = await loadToken(mint);

  const name = token?.name || token?.symbol || 'Unknown Token';
  const symbol = token?.symbol || '';
  const price = fmtPrice(token?.price);
  const mcap = fmtMcap(token?.marketCap);
  const change = token?.priceChange24h ?? null;
  const conviction = token?.conviction ?? null;

  // Build title
  let title = symbol ? `${name} (${symbol})` : name;
  title += ' - HolDEX';

  // Build description
  const parts = [];
  if (price) parts.push(price);
  if (change !== null) {
    const sign = change >= 0 ? '+' : '';
    parts.push(`${sign}${change.toFixed(2)}% 24h`);
  }
  if (mcap) parts.push(`MCap ${mcap}`);
  if (shareCard.isEmergingCult(token)) parts.push('Diamond Hands: Emerging Cult');
  else if (conviction !== null) parts.push(`Diamond Hands ${Math.round(conviction)}%`);

  let description = parts.length > 0
    ? parts.join(' | ')
    : 'View token details, price charts, holder analytics, and diamond hands conviction data.';
  description += ' | HolDEX - Solana Diamond Hands Terminal';

  const tokenPageUrl = `${SITE_URL}/token.html?mint=${encodeURIComponent(mint)}`;
  // The link people share. og:url names it rather than token.html: Facebook and LinkedIn re-read
  // og:url, and token.html is a static page whose tags are the site's own banner.
  const shareUrl = `${SITE_URL}/share/${encodeURIComponent(mint)}`;
  const imageBase = process.env.NODE_ENV === 'production' ? API_PUBLIC_URL : `${req.protocol}://${req.get('host')}`;
  // A raster image for every unfurler (none of X, Discord, Telegram, iMessage or Facebook shows an SVG
  // og:image). The hour in the URL lets a link shared again later show today's stats: unfurlers
  // cache an image by its URL for days.
  const ogImageUrl = `${imageBase}/share/${encodeURIComponent(mint)}/og-image.jpg?h=${Math.floor(Date.now() / 3600000)}`;
  const imageAlt = `${symbol ? '$' + symbol : name} on HolDEX: price, market cap, holders and diamond hands`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300'); // 5 min cache

  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="color-scheme" content="dark">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">

<!-- Open Graph -->
<meta property="og:type" content="website">
<meta property="og:site_name" content="HolDEX">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${esc(ogImageUrl)}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(imageAlt)}">
<meta property="og:url" content="${esc(shareUrl)}">

<!-- Twitter Card -->
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(ogImageUrl)}">
<meta name="twitter:image:alt" content="${esc(imageAlt)}">

<!-- Redirect browsers to the real page. The API's CSP (script-src 'self') blocks inline
     scripts, so the meta refresh and the link below are the redirect. -->
<meta http-equiv="refresh" content="0; url=${esc(tokenPageUrl)}">
<link rel="canonical" href="${esc(shareUrl)}">
</head>
<body style="background:#07080c;color:#6b6b74;font-family:sans-serif">
<p>Redirecting to <a href="${esc(tokenPageUrl)}">${esc(title)}</a>...</p>
</body>
</html>`);
}));

/**
 * The card's token fields, with the holder count. The tokens table has none; it lives in the
 * holder-count cache / snapshots, and is only looked up for a known token, so random mints don't
 * reach the holder tables.
 */
async function loadCardToken(mint) {
  const token = await loadToken(mint);
  if (!token) return token;
  // The banner lives on the curated row (DexScreener's header image); the token detail cache
  // carries it only after someone opened the page.
  const [holders, curated] = await Promise.all([
    token.holders ? token.holders : holderCounts.getDisplayCounts([mint]).then(c => c[mint] || null).catch(() => null),
    token.bannerUrl ? null : db.getCuratedToken(mint).catch(() => null)
  ]);
  token.holders = holders;
  if (!token.bannerUrl && curated?.bannerUrl) token.bannerUrl = curated.bannerUrl;
  if (!token.logoUri && curated?.logoUri) token.logoUri = curated.logoUri;
  return token;
}

// Rendered PNGs, per process. A shared link is fetched by several unfurlers within seconds (X,
// Telegram, Discord each fetch their own copy, and again per chat), and each render fetches the
// logo and rasterises 1200x630, so one render serves them all for a while. Small on purpose: the
// API runs on 512 MB, and a card is around 100-300 KB.
const CARD_TTL_MS = 10 * 60 * 1000;
const CARD_CACHE_MAX = 30;
const cardCache = new Map(); // mint -> { buffer, at }
const cardInFlight = new Map(); // mint -> Promise<Buffer|null>

function cachedCard(mint) {
  const hit = cardCache.get(mint);
  if (!hit) return null;
  if (Date.now() - hit.at > CARD_TTL_MS) { cardCache.delete(mint); return null; }
  return hit.buffer;
}

function rememberCard(mint, buffer) {
  cardCache.delete(mint);
  cardCache.set(mint, { buffer, at: Date.now() });
  while (cardCache.size > CARD_CACHE_MAX) cardCache.delete(cardCache.keys().next().value);
}

function renderCard(mint) {
  let p = cardInFlight.get(mint);
  if (p) return p;
  p = (async () => {
    const token = await loadCardToken(mint);
    const png = await shareCard.renderCardImage(token, mint);
    // Only a known token's card is kept: an unknown mint's placeholder is cheap to draw, and
    // keeping it would let random mints push real cards out of the cache.
    if (png && token) rememberCard(mint, png);
    return png;
  })();
  const forget = () => cardInFlight.delete(mint);
  p.then(forget, forget);
  cardInFlight.set(mint, p);
  return p;
}

/**
 * GET /share/:mint/og-image(.jpg|.png)
 * The token's preview card as JPEG (the .png path is what pages from before 2026-12-06 link):
 * its banner, logo, name, ticker, price, market cap, holders and
 * diamond hands. Falls back to the SVG if sharp is unavailable.
 */
async function sendCardPng(req, res) {
  const { mint } = req.params;
  if (!MINT_RE.test(mint)) return res.status(400).send('Invalid mint');

  let png = cachedCard(mint);
  if (!png) {
    try {
      png = await renderCard(mint);
    } catch (err) {
      console.warn('[Share] card render failed -', err.message);
      png = null;
    }
  }
  if (res.headersSent) return;
  if (!png) return sendCardSvg(req, res);
  res.setHeader('Content-Type', 'image/jpeg');
  // Unfurlers fetch cross-origin; helmet's default CORP (same-origin) would block a browser
  // showing it, e.g. the token page's own meta tags previewed by an extension.
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'public, max-age=600'); // 10 min cache
  res.send(png);
}

/**
 * GET /share/:mint/og-image.svg
 * The same card as SVG, without the logo (an SVG can't embed a remote image that unfurlers or
 * <img> would load). Kept for the PNG's fallback and for tests that read the card's text.
 */
async function sendCardSvg(req, res) {
  const { mint } = req.params;
  if (!MINT_RE.test(mint)) return res.status(400).send('Invalid mint');
  const token = await loadCardToken(mint);
  const svg = shareCard.renderCardSvg(token, mint, null);
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'public, max-age=600'); // 10 min cache
  res.send(svg);
}

router.get('/:mint/og-image.svg', asyncHandler(sendCardSvg));
router.get('/:mint/og-image.jpg', asyncHandler(sendCardPng));
router.get('/:mint/og-image.png', asyncHandler(sendCardPng));
router.get('/:mint/og-image', asyncHandler(sendCardPng));

module.exports = router;


