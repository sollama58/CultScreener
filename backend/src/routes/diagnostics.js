/**
 * Read-only diagnostics API: the admin panel's diagnostic numbers (Helius credits, detailed
 * health, dashboard counts, New Pairs, King of the Pill) for scripts and agents that hold a key
 * instead of an admin session.
 *
 *   GET /api/diagnostics                 index: what is here
 *   GET /api/diagnostics/helius-credits  last 31 days by method and by job/route, last 48 hours,
 *                                        month to date and projected (services/heliusCredits.js)
 *   GET /api/diagnostics/health          the /health/detailed report (always 200; read .status)
 *   GET /api/diagnostics/stats           the admin dashboard counts
 *   GET /api/diagnostics/new-pairs       the New Pairs preview and settings (Postgres reads only)
 *   GET /api/diagnostics/king-of-pill    the override, the automatic King and recent reigns
 *
 * Auth: `Authorization: Bearer <DIAGNOSTICS_API_KEY>` (or `X-Diagnostics-Key`). Never a query
 * parameter, which would land in access logs. With the key unset, or shorter than
 * MIN_KEY_LENGTH, every route answers 404 as if the API did not exist. Only GET is routed and
 * nothing here writes. The only upstream calls are /health's probes (one Helius getHealth, one
 * Jupiter check), the same as the admin panel's; everything else reads Postgres and the cache.
 * A leaked key exposes numbers and token lists already shown in the admin panel, nothing more.
 */
const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const db = require('../services/database');
const { asyncHandler } = require('../middleware/validation');

const MIN_KEY_LENGTH = 32;

function configuredKey(env = process.env) {
  const key = (env.DIAGNOSTICS_API_KEY || '').trim();
  return key.length >= MIN_KEY_LENGTH ? key : null;
}

function presentedKey(req) {
  const auth = req.header('Authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  return (m ? m[1] : req.header('X-Diagnostics-Key') || '').trim();
}

// Compares SHA-256 digests so the comparison takes the same time whatever the lengths
function keyMatches(presented, expected) {
  const a = crypto.createHash('sha256').update(presented).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function requireDiagnosticsKey(req, res, next) {
  const expected = configuredKey();
  if (!expected) return res.status(404).json({ error: 'Not found' });
  const presented = presentedKey(req);
  if (!presented || !keyMatches(presented, expected)) {
    return res.status(401).json({ error: 'Invalid or missing diagnostics key' });
  }
  next();
}

// 30 a minute per caller: the reads are cached or cheap, but /health runs every dependency check
const diagnosticsLimiter = require('../middleware/rateLimit').rateLimit({
  windowMs: 60000,
  max: 30,
  message: { error: 'Too many requests.' },
  standardHeaders: true,
  legacyHeaders: false
});

router.use(diagnosticsLimiter);
router.use(requireDiagnosticsKey);
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  // Read-only: anything but GET (and HEAD, which Express answers from the GET route) is refused
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.set('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Read-only API: only GET is allowed' });
  }
  next();
});

const ROUTES = {
  'helius-credits': 'Helius credit spend: last 31 days by method and by job/route, last 48 hours, month to date and projected. ?fresh=true skips the 30s cache.',
  health: 'Detailed health: database, RPC, cache, Jupiter, circuit breakers, request queues, memory, job queue. Always 200; read .status.',
  stats: 'Admin dashboard counts: submissions, votes, tokens, API keys, watchlist, bug reports.',
  'new-pairs': 'New Pairs (Emerging Cults finder): the ranked preview, detector health, today\'s Helius spend against the cap, and the settings.',
  'king-of-pill': 'King of the Pill: the override, the automatic King and the last 10 reigns.'
};

router.get('/', (req, res) => {
  res.json({
    service: 'HolDEX-api',
    readOnly: true,
    endpoints: Object.fromEntries(Object.entries(ROUTES).map(([k, v]) => [`/api/diagnostics/${k}`, v]))
  });
});

router.get('/helius-credits', asyncHandler(async (req, res) => {
  res.json(await require('../services/heliusCredits').getUsage({ fresh: req.query.fresh === 'true' }));
}));

router.get('/health', asyncHandler(async (req, res) => {
  res.json(await require('./health').buildDetailedHealth());
}));

router.get('/stats', asyncHandler(async (req, res) => {
  res.json(await db.getAdminStats());
}));

router.get('/new-pairs', asyncHandler(async (req, res) => {
  const newPairAdmin = require('../services/newPairAdmin');
  const newPairSettings = require('../services/newPairSettings');
  const [preview, settings] = await Promise.all([newPairAdmin.preview(), newPairSettings.get()]);
  res.json({ preview, settings, bounds: newPairSettings.BOUNDS });
}));

router.get('/king-of-pill', asyncHandler(async (req, res) => {
  const kingOfPill = require('../services/kingOfPill');
  const [override, auto, reigns] = await Promise.all([
    db.getSetting('king_of_pill_mint'),
    kingOfPill.getCurrentKing().catch(() => null),
    kingOfPill.getReigns(10).catch(() => [])
  ]);
  res.json({ override: override || null, auto, reigns });
}));

module.exports = router;
module.exports.requireDiagnosticsKey = requireDiagnosticsKey;
module.exports.configuredKey = configuredKey;
module.exports.MIN_KEY_LENGTH = MIN_KEY_LENGTH;
