/**
 * Home page tables (run with: node --test frontend/js/homeTables.test.js).
 * The leaderboard is read past its 100-row page cap, random-order tables get no top-3 highlight,
 * and the board's share image takes the Top 10 as the board ranks it.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const TOKEN_TABLE = fs.readFileSync(path.join(__dirname, 'tokenTable.js'), 'utf8');

function load(board) {
  const calls = [];
  const ctx = {
    console,
    api: {
      tokens: {
        async leaderboardConviction(params, options) {
          calls.push({ ...params, fresh: !!(options && options.fresh) });
          return board(params);
        }
      }
    },
    utils: { escapeHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;') }
  };
  vm.createContext(ctx);
  vm.runInContext(TOKEN_TABLE + '\nthis.tokenTable = tokenTable;', ctx);
  return { ctx, calls };
}

const tok = i => ({ mintAddress: `M${i}` });

test('loadBoard reads every page up to total', async () => {
  const all = Array.from({ length: 230 }, (_, i) => tok(i));
  const { ctx, calls } = load(({ limit, offset }) => ({ tokens: all.slice(offset, offset + limit), total: all.length }));
  const result = await ctx.tokenTable.loadBoard();
  assert.strictEqual(result.tokens.length, 230);
  assert.strictEqual(result.total, 230);
  assert.deepStrictEqual(calls.map(c => c.offset), [0, 100, 200]);
});

test('loadBoard makes one request when everything fits, and passes fresh through', async () => {
  const first = { tokens: [tok(1), tok(2)], total: 2 };
  const { ctx, calls } = load(() => first);
  const result = await ctx.tokenTable.loadBoard({ fresh: true });
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].fresh, true);
  assert.strictEqual(result.tokens.length, 2);
  assert.notStrictEqual(result.tokens, first.tokens, 'the cached array is not handed out');
});

test('loadBoard keeps each mint once when rows shift between pages', async () => {
  const { ctx } = load(({ offset }) => (offset === 0
    ? { tokens: Array.from({ length: 100 }, (_, i) => tok(i)), total: 101 }
    : { tokens: [tok(99), tok(100)], total: 101 }));
  const result = await ctx.tokenTable.loadBoard();
  assert.strictEqual(result.tokens.length, 101);
});

test('loadBoard keeps the pages that loaded when a later page fails', async () => {
  const all = Array.from({ length: 230 }, (_, i) => tok(i));
  const { ctx } = load(({ limit, offset }) => {
    if (offset === 100) throw new Error('429');
    return { tokens: all.slice(offset, offset + limit), total: all.length };
  });
  const result = await ctx.tokenTable.loadBoard();
  assert.strictEqual(result.tokens.length, 130);
  assert.strictEqual(result.total, 230);
});

test('a plain rank cell has no top-3 highlight', () => {
  const { ctx } = load(() => ({ tokens: [], total: 0 }));
  assert.match(ctx.tokenTable.rankCell(1), /tt-rank-top/);
  assert.doesNotMatch(ctx.tokenTable.rankCell(1, { plain: true }), /tt-rank-top/);
});

// The board's share image: the Top 10 as the board ranks it, whatever the ranking
function loadBoard() {
  const src = fs.readFileSync(path.join(__dirname, 'homeBoard.js'), 'utf8');
  const shot = fs.readFileSync(path.join(__dirname, 'boardShot.js'), 'utf8');
  const ctx = { console, document: { addEventListener() {} }, tokenTable: { athPct: () => null } };
  vm.createContext(ctx);
  vm.runInContext(src + '\nthis.homeBoard = homeBoard;\n' + shot + '\nthis.boardShot = boardShot;', ctx);
  const b = ctx.homeBoard;
  const mcap = { value: '', selectedIndex: 0, options: [{ text: 'Any MCap' }] };
  const search = { value: '' };
  b.root = { querySelector: sel => (sel === '#board-mcap' ? mcap : sel === '#board-search' ? search : null) };
  return { b, mcap, search, shot: ctx.boardShot };
}

const rows = [
  { mintAddress: 'A', name: 'A', diamondHandsScore: 70, holders: 500, _originalIndex: 0 },
  { mintAddress: 'B', name: 'B', diamondHandsScore: null, holders: 900, _originalIndex: 1 },
  { mintAddress: 'C', name: 'C', diamondHandsScore: 90, holders: 100, _originalIndex: 2 },
];

test('the share list follows the board ranking and leaves out tokens with no figure', () => {
  const { b } = loadBoard();
  b.sort = 'dh';
  b.dir = 'desc';
  b._rows = b.sortRows(rows.slice());
  const spec = b.shareSpec();
  assert.deepStrictEqual(spec.list.map(t => t.mintAddress), ['C', 'A']);
  assert.deepStrictEqual(spec.list.map(t => t._v), [90, 70]);
  assert.strictEqual(spec.rankLabel, 'Diamond Hands');
  assert.strictEqual(spec.asc, false);
  assert.strictEqual(spec.scope, 'All tokens');

  b.sort = 'holders';
  b._rows = b.sortRows(rows.slice());
  assert.deepStrictEqual(b.shareSpec().list.map(t => t.mintAddress), ['B', 'A', 'C']);
  assert.strictEqual(b.shareSpec().rankLabel, 'Holders');
});

test('the share title names a column ranking and the direction, and the tag names the list and filters', () => {
  const { b, mcap, search } = loadBoard();
  b.sort = 'mcap';
  b.dir = 'asc';
  b.list = 'tech';
  mcap.value = '1000000-10000000';
  mcap.selectedIndex = 1;
  mcap.options.push({ text: '$1M - $10M' });
  search.value = 'cat';
  b._rows = [];
  const spec = b.shareSpec();
  assert.strictEqual(spec.rankLabel, 'Market cap');
  assert.strictEqual(spec.asc, true);
  assert.strictEqual(spec.scope, 'Tech · $1M - $10M · Filtered');
});

test('the share image writes each ranking in its own units', () => {
  const { shot } = loadBoard();
  const { metric, fmtPct, fmtMcap } = shot._test;
  assert.strictEqual(metric('dh').fmt(94.12), '94.1');
  assert.strictEqual(metric('held').fmt(58.6), '59%');
  assert.strictEqual(metric('holders').fmt(117959), '117,959');
  assert.strictEqual(fmtPct(6245.4), '+6,245%');
  assert.strictEqual(fmtPct(-8.43), '-8.4%');
  assert.strictEqual(fmtMcap(15290000), '$15.3M');
});

test('the board share links back to the board as ranked', () => {
  const { b } = loadBoard();
  b.sort = 'dh';
  b.dir = 'desc';
  b._rows = [];
  assert.strictEqual(b.shareSpec().link, 'https://holdex.live/');
});
