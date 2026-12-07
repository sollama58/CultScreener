/**
 * New Pairs cheap tier against a real Postgres, with Jupiter and DexScreener faked:
 * filing by the floors, the recheck ladder ending in a delete, the market refresh with
 * its stored series, and the DexScreener fallback leaving holder data alone.
 *
 * Runs only when TEST_DATABASE_URL is set (CI provides a Postgres service).
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');

const DB_URL = process.env.TEST_DATABASE_URL;

if (!DB_URL) {
  test('new pairs market DB tests (skipped: TEST_DATABASE_URL not set)', { skip: true }, () => {});
} else {
  process.env.DATABASE_URL = DB_URL;
  delete process.env.REDIS_URL;

  const db = require('./database');
  const store = require('./newPairStore');
  const { createMarket } = require('./newPairMarket');

  const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
  const T0 = Date.UTC(2026, 10, 12, 12);
  const mint = (c) => `NpMkt${c}`.padEnd(43, '1');
  const [BIG, SMALL, UNKNOWN, OLD, LATE] = ['A', 'B', 'C', 'D', 'E'].map(mint);
  const ALL = [BIG, SMALL, UNKNOWN, OLD, LATE];

  let clock = T0;
  let jupRows = {};        // mint -> partial Jupiter row
  let jupFails = false;
  let dexPairs = [];
  const jupCalls = []; const dexCalls = [];
  const jupiter = {
    async getTokensBatch(mints) {
      jupCalls.push(mints);
      if (jupFails) throw Object.assign(new Error('Request failed'), { response: { status: 503 } });
      return mints.filter(m => jupRows[m]).map(m => ({ id: m, name: `Token ${m.slice(5, 6)}`, symbol: 'T', launchpad: 'bags.fun', ...jupRows[m] }));
    },
  };
  const market = createMarket({
    jupiter, now: () => clock, pauseMs: 0, pause: async () => {}, log: { warn() {} },
    fetchDexScreener: async (mints) => { dexCalls.push(mints); return dexPairs.filter(p => mints.includes(p.baseToken.address)); },
  });

  const row = async (m) => (await db.pool.query('SELECT * FROM newpair_tokens WHERE mint_address = $1', [m])).rows[0];
  const points = async (m) => (await db.pool.query(
    'SELECT p.* FROM newpair_points p JOIN newpair_tokens t ON t.id = p.token_id WHERE t.mint_address = $1 ORDER BY p.at', [m])).rows;
  const clean = async () => { await store.ensureSchema(); await db.pool.query('DELETE FROM newpair_tokens WHERE mint_address = ANY($1)', [ALL]); };
  const grad = (m, at) => ({ mint: m, quoteMint: null, graduatedAt: at, signature: `sig-${m.slice(5, 6)}`, slot: 1 });

  describe('newPairMarket', () => {
    before(async () => {
      await clean();
      await store.insertGraduations('meteora-dbc', 'Meteora DBC', [
        grad(BIG, T0 - 5 * MIN), grad(SMALL, T0 - 5 * MIN), grad(UNKNOWN, T0 - 5 * MIN), grad(OLD, T0 - 4 * DAY), grad(LATE, T0 - 2 * HOUR),
      ]);
    });
    after(async () => { await clean(); await db.pool.end(); });

    test('fileNewTokens: above the floors is active, below gets a recheck, unknown waits, too old is deleted', async () => {
      jupRows = {
        [BIG]: { mcap: 90000, liquidity: 20000, usdPrice: 0.00009, holderCount: 800 },
        [SMALL]: { mcap: 9000, liquidity: 20000, holderCount: 40 },
        [OLD]: { mcap: 100, liquidity: 50 },
        [LATE]: { mcap: 30000, liquidity: 1000 },
      };
      const tally = await market.fileNewTokens();
      assert.deepStrictEqual({ ...tally }, { calls: 1, active: 1, below: 2, deleted: 1, waiting: 1, error: null });

      const big = await row(BIG);
      assert.strictEqual(big.status, 'active');
      assert.strictEqual(big.name, 'Token A');
      assert.strictEqual(big.launchpad, 'Bags');          // Jupiter's label refines the detector's
      assert.strictEqual(big.jup_launchpad, 'bags.fun');
      assert.strictEqual(big.holder_count, 800);
      assert.strictEqual(new Date(big.holders_at).getTime(), T0);
      assert.strictEqual(big.peak_mcap, 90000);
      assert.strictEqual(big.market_source, 'jupiter');
      assert.strictEqual(new Date(big.active_at).getTime(), T0);

      const small = await row(SMALL);
      assert.strictEqual(small.status, 'below_floor');
      assert.strictEqual(new Date(small.next_recheck_at).getTime(), T0 - 5 * MIN + HOUR);
      const late = await row(LATE);
      assert.strictEqual(late.recheck_step, 1);
      assert.strictEqual(new Date(late.next_recheck_at).getTime(), T0 - 2 * HOUR + 6 * HOUR);
      assert.strictEqual((await row(UNKNOWN)).status, 'new');
      assert.strictEqual(await row(OLD), undefined);
    });

    test('a token Jupiter still does not know an hour after graduating is filed below the floor', async () => {
      clock = T0 + HOUR;
      const tally = await market.fileNewTokens();
      assert.strictEqual(tally.below, 1);
      assert.strictEqual((await row(UNKNOWN)).status, 'below_floor');
      assert.strictEqual((await row(UNKNOWN)).recheck_step, 1);
    });

    test('recheck: only due tokens are read; a late bloomer becomes active, the rest move up the ladder', async () => {
      clock = T0 + HOUR;
      jupCalls.length = 0;
      jupRows[SMALL] = { mcap: 60000, liquidity: 8000, holderCount: 300 };
      const tally = await market.recheck();
      assert.deepStrictEqual(jupCalls, [[SMALL]]);       // UNKNOWN and LATE are not due yet
      assert.strictEqual(tally.active, 1);
      assert.strictEqual((await row(SMALL)).status, 'active');
      assert.strictEqual((await row(SMALL)).next_recheck_at, null);

      // LATE's last look (+3d) passes while it is still below: deleted
      clock = T0 - 2 * HOUR + 3 * DAY + MIN;
      await db.pool.query(`UPDATE newpair_tokens SET next_recheck_at = to_timestamp($2 / 1000.0) WHERE mint_address = $1`, [LATE, clock - MIN]);
      const last = await market.recheck();
      assert.ok(last.deleted >= 1);
      assert.strictEqual(await row(LATE), undefined);
      clock = T0 + HOUR;
    });

    test('refreshMarket: updates rows, tracks the peak, thins the series and slows down under the floors', async () => {
      clock = T0 + HOUR + 10 * MIN;
      jupRows[BIG] = { mcap: 150000, liquidity: 30000, usdPrice: 0.00015, holderCount: 1200 };
      jupRows[SMALL] = { mcap: 2000, liquidity: 100, holderCount: 280 };   // rugged after listing
      let tally = await market.refreshMarket();
      assert.strictEqual(tally.due, 2);
      assert.strictEqual(tally.refreshed, 2);
      assert.strictEqual(tally.live, 1);
      assert.strictEqual(tally.underFloor, 1);
      assert.strictEqual(tally.points, 2);
      assert.strictEqual(tally.source, 'jupiter');
      let big = await row(BIG);
      assert.strictEqual(big.peak_mcap, 150000);
      assert.strictEqual(new Date(big.next_market_at).getTime(), clock + 9 * MIN);
      const small = await row(SMALL);
      assert.strictEqual(small.status, 'active');         // stays listed, shown as rugged
      assert.strictEqual(small.peak_mcap, 60000);
      assert.strictEqual(new Date(small.next_market_at).getTime(), clock + 55 * MIN);

      // 10 minutes later: only the live token is due, and no new point yet (hourly)
      clock += 10 * MIN;
      jupRows[BIG] = { mcap: 120000, liquidity: 30000, holderCount: 1250 };
      tally = await market.refreshMarket();
      assert.strictEqual(tally.due, 1);
      assert.strictEqual(tally.points, 0);
      big = await row(BIG);
      assert.strictEqual(big.mcap, 120000);
      assert.strictEqual(big.peak_mcap, 150000);          // the peak does not come down
      assert.strictEqual((await points(BIG)).length, 1);

      // An hour after the first point: a second one
      clock += 50 * MIN;
      tally = await market.refreshMarket();
      assert.strictEqual(tally.points, 2);
      const series = await points(BIG);
      assert.deepStrictEqual(series.map(p => p.holder_count), [1200, 1250]);
      assert.deepStrictEqual(series.map(p => p.mcap), [150000, 120000]);
    });

    test('Jupiter down: DexScreener updates price, market cap and liquidity; holders keep their age', async () => {
      clock += 10 * MIN;
      const before = await row(BIG);
      jupFails = true;
      dexCalls.length = 0;
      dexPairs = [{ baseToken: { address: BIG }, priceUsd: '0.0002', marketCap: 200000, liquidity: { usd: 41000 }, volume: { h1: 5000 } }];
      const tally = await market.refreshMarket();
      assert.strictEqual(tally.source, 'dexscreener');
      assert.strictEqual(tally.error, null);
      assert.deepStrictEqual(dexCalls, [[BIG]]);
      const big = await row(BIG);
      assert.strictEqual(big.mcap, 200000);
      assert.strictEqual(big.liquidity, 41000);
      assert.strictEqual(big.peak_mcap, 200000);
      assert.strictEqual(big.market_source, 'dexscreener');
      assert.strictEqual(big.holder_count, 1250);
      assert.strictEqual(new Date(big.holders_at).getTime(), new Date(before.holders_at).getTime());
      assert.strictEqual(big.name, 'Token A');
      assert.deepStrictEqual(big.market.dexStats, { '1h': { volume: 5000 } });
      assert.ok(big.market.audit, 'Jupiter audit data is kept');
      jupFails = false;
    });

    test('a token no source returns is pushed back an hour, not re-read every run', async () => {
      clock += 10 * MIN;
      delete jupRows[BIG];
      const tally = await market.refreshMarket();
      assert.strictEqual(tally.missing, 1);
      assert.strictEqual(new Date((await row(BIG)).next_market_at).getTime(), clock + 55 * MIN);
    });

    test('both sources down: the run reports it and nothing is rescheduled', async () => {
      clock += 2 * HOUR;
      jupFails = true;
      const failing = createMarket({
        jupiter, now: () => clock, pauseMs: 0, pause: async () => {}, log: { warn() {} },
        fetchDexScreener: async () => { throw Object.assign(new Error('x'), { response: { status: 429 } }); },
      });
      const before = await row(BIG);
      const tally = await failing.refreshMarket();
      assert.match(tally.error, /both sources failed: 429/);
      assert.strictEqual(new Date((await row(BIG)).next_market_at).getTime(), new Date(before.next_market_at).getTime());
      jupFails = false;
    });

    test('scoreActive: scores refreshed tokens once, marks rugged and pending, and unlists open authorities', async () => {
      clock += HOUR;
      jupRows[BIG] = {
        mcap: 180000, liquidity: 30000, holderCount: 1500,
        stats24h: { buyVolume: 60000, sellVolume: 40000, numTraders: 200, numNetBuyers: 100, priceChange: 10 },
        audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: false },
      };
      await market.refreshMarket();
      let tally = await market.scoreActive();
      assert.deepStrictEqual(tally, { scored: 2, rugged: 1, pending: 2, unlisted: 1, marks: 0 });

      const big = await row(BIG);
      assert.ok(Number(big.score) > 0 && Number(big.score) <= 100, `score ${big.score}`);
      assert.strictEqual(big.rugged, false);
      assert.strictEqual(big.holders_pending, true);
      assert.strictEqual(big.unlisted_reason, 'authority_enabled');
      assert.strictEqual(new Date(big.scored_at).getTime(), clock);
      assert.ok(big.score_parts.terms.breadth > 0);
      assert.ok('growth' in big.score_parts.terms, 'holder growth comes from the stored series');
      assert.strictEqual(big.score_parts.riskParts.rug, 1);

      const small = await row(SMALL);    // fell under the liquidity floor after listing
      assert.strictEqual(small.rugged, true);
      assert.strictEqual(small.score_parts.riskParts.rug, 0.25);
      assert.strictEqual(small.unlisted_reason, null);

      // Nothing changed since: nothing to score
      tally = await market.scoreActive();
      assert.strictEqual(tally.scored, 0);

      // A spam name on the blocklist is unlisted by the same run
      clock += 5 * MIN;
      await db.pool.query(`UPDATE newpair_tokens SET scored_at = NULL WHERE mint_address = $1`, [SMALL]);
      await market.scoreActive({ loadBlockedNames: async () => new Set(['token b']) });
      assert.strictEqual((await row(SMALL)).unlisted_reason, 'blocked_name');
      await db.pool.query(`UPDATE newpair_tokens SET scored_at = NULL WHERE mint_address = $1`, [SMALL]);
      await market.scoreActive({ loadBlockedNames: async () => new Set() });
      assert.strictEqual((await row(SMALL)).unlisted_reason, null);

      // A top-50 sample (the holder tier, PR 4) lifts "pending" on the next refresh
      clock += 10 * MIN;
      await market.refreshMarket();
      const id = big.id;
      tally = await market.scoreActive({
        loadSamples: async () => new Map([[id, { takenAt: clock - HOUR, top1: 3, top10: 18, top50: 40, devPct: 0.5, dustShare: 0.2, retention12: 0.9 }]]),
      });
      assert.strictEqual(tally.scored, 1);
      const after = await row(BIG);
      assert.strictEqual(after.holders_pending, false);
      assert.ok(after.score_parts.terms.retention > 0.8);

      // The holder cuts read the latest sample whatever its age: a farm's near-empty top ten
      clock += 10 * MIN;
      jupRows[BIG].audit = { mintAuthorityDisabled: true, freezeAuthorityDisabled: true };
      await market.refreshMarket();
      await market.scoreActive({ loadSamples: async () => new Map([[id, { takenAt: clock - 3 * DAY, top1: 0.06, top10: 0.5, top50: 2.5, equalBags: true }]]) });
      assert.strictEqual((await row(BIG)).unlisted_reason, 'fake_holders');
    });

    test('scoreActive: stores a mark as a token passes 1 day, once, and none when it is first seen too late', async () => {
      assert.deepStrictEqual((await row(BIG)).marks, {}, 'an hour after bonding no mark is due');
      clock = T0 + DAY + 20 * MIN;
      await market.refreshMarket();
      let tally = await market.scoreActive({ loadSamples: async () => new Map() });
      assert.strictEqual(tally.marks, 2);                  // BIG and SMALL
      const big = await row(BIG);
      assert.deepStrictEqual(Object.keys(big.marks), ['1']);
      const mark = big.marks['1'];
      assert.strictEqual(mark.at, clock);
      assert.strictEqual(mark.ageH, 24.4);
      assert.strictEqual(mark.score, Number(big.score));
      assert.strictEqual(mark.holders, 1500);
      assert.strictEqual(mark.mcap, 180000);
      assert.strictEqual(mark.rugged, false);
      assert.strictEqual(mark.f.holders, 1500);
      assert.ok(mark.f.netBuyerRatio > 0 && !('retention12' in mark.f), 'the features the scorer had, nothing null');
      assert.strictEqual((await row(SMALL)).marks['1'].rugged, true);

      // Scored again inside the same mark's window: the first mark stays
      clock += HOUR;
      jupRows[BIG] = { ...jupRows[BIG], holderCount: 1700 };
      await market.refreshMarket();
      tally = await market.scoreActive({ loadSamples: async () => new Map() });
      assert.strictEqual(tally.marks, 0);
      assert.strictEqual((await row(BIG)).marks['1'].holders, 1500);

      // Day 3 was missed by more than 12 hours (worker down): not filled in with late data
      clock = T0 + 3 * DAY + 13 * HOUR;
      await market.refreshMarket();
      tally = await market.scoreActive({ loadSamples: async () => new Map() });
      assert.strictEqual(tally.marks, 0);
      assert.deepStrictEqual(Object.keys((await row(BIG)).marks), ['1']);
    });
  });
}
