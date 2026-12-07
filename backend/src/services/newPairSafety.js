/**
 * New Pairs safety cuts: why a scored token is kept off the public list, or null.
 * Pure, no I/O. newPairMarket.scoreActive stores the answer as unlisted_reason, which
 * the public list, the lite page and the holder shortlist all leave out.
 *
 *   authority_enabled  mint or freeze authority still on (Jupiter's audit)
 *   blocked_name       the name is on the admin's blocklist (newPairSettings.blockedNames)
 *   jupiter_suspicious Jupiter's audit flags the token (audit.isSus)
 *   concentrated       the top 10 wallets hold 40% of the supply or more
 *   fake_holders       the top 10 wallets hold almost nothing (see FAKE_BOOK)
 *
 * The concentration cut is TrenchScanner's (SAFETY_REJECT_TOP10_HOLDER_PCT in
 * packages/core/src/screenCuts.ts, where it gates every alert). Both holder cuts read
 * the finder's own top-50 sample, which leaves out pools, curves, lockers and burn
 * wallets (newPairHolders.js), so a pool's share is never read as a holder's. A token
 * with no sample yet is not judged on them.
 *
 * The holder cuts read the latest complete sample whatever its age. An unlisted token
 * leaves the holder shortlist and is not sampled again, so an age limit would relist it
 * once its sample aged out, re-check it (credits), and unlist it again, every 36 hours.
 *
 * fake_holders, 2026-12-07: a farm deploys the same names over and over ("GOTF",
 * "American Crypto Reserve", "United States Oil Fund", ...), each with ~2,000-3,000
 * holders whose top 10 own 0.2-3.2% of the supply in near-identical bags, organic score
 * 0 and market caps of $2M-$250M. On the live list that day 39 of the 103 sampled tokens
 * had a top 10 under 3.3%, every one of them from that farm; the lowest real token
 * was at 3.8%. A memecoin's ten largest wallets owning under 2% is not a holder base.
 */

const TOP10_MAX_PCT = 40;
// Under `pct` always; under `bundledPct` when the top ten hold equal bags
const FAKE_BOOK = { pct: 2, bundledPct: 5 };

// The spam names the owner asked to exclude on 2026-12-07, spelled as given. Editable in
// the admin panel (New Pairs settings); this list is what a fresh install starts with.
const DEFAULT_BLOCKED_NAMES = Object.freeze([
  'American Crypto Reserve',
  'UOX',
  'National Oil Fund',
  'United States Oil Index',
  'United States Oil Venutres',
  'United States Oil Ventures',
  'GOTF',
  'United States Oil Fund',
  'UBF',
]);

/**
 * The form names are compared in: the whole name, case and surrounding or repeated
 * spaces ignored ("NATIONAL OIL FUND " is "National Oil Fund"). Only a complete match
 * counts: "National Oil Fund 2" or "UBF Cat" are other names.
 */
function normalizeName(name) {
  return typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

const has = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * @param {Object} t
 * @param {string|null} t.name
 * @param {Object|null} t.market   stored Jupiter market blob ({ audit })
 * @param {Object|null} t.sample   latest complete top-50 sample ({ top10, equalBags })
 * @param {Set<string>} blocked    normalized blocked names
 * @returns {string|null}
 */
function unlistedReason({ name, market, sample }, blocked = new Set()) {
  const audit = market?.audit || {};
  if (audit.mintAuthorityDisabled === false || audit.freezeAuthorityDisabled === false) return 'authority_enabled';
  const key = normalizeName(name);
  if (key && blocked.has(key)) return 'blocked_name';
  if (audit.isSus === true) return 'jupiter_suspicious';
  const top10 = sample?.top10;
  if (has(top10)) {
    if (top10 >= TOP10_MAX_PCT) return 'concentrated';
    if (top10 < FAKE_BOOK.pct || (sample.equalBags && top10 < FAKE_BOOK.bundledPct)) return 'fake_holders';
  }
  return null;
}

module.exports = { unlistedReason, normalizeName, DEFAULT_BLOCKED_NAMES, TOP10_MAX_PCT, FAKE_BOOK };
