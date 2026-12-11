// Board share image (2026-12-11): the home board's Top 10 for whatever it is ranked by, in the
// Arcade look of the redesigned home page. The top three get big cards across the top (#1 in the
// middle, raised and lit), ranks 4-10 sit in two columns of compact rows under them, and the
// title says what the list is ranked by ("TOP 10 BY DIAMOND HANDS"), with the list and any market
// cap filter in a tag beside it. It follows the board exactly as the viewer sees it: the list tab,
// the ranking and its direction, the search and the market cap filter.
//
// It replaced the two lens-specific images the board inherited from its old tabs (the
// html2canvas Performance card and the vs SOL Top 3/Top 10 image), so every ranking now shares.
// Drawn on a canvas with chartShot.js's drawing, copy and download helpers, in the share dialog
// the King of the Pill image uses (kotp-share-* in home.css), opened from the board's Share button.
const boardShot = (() => {
  const W = 1200;
  const H = 675;
  const X0 = 48;
  const INNER = W - X0 * 2;
  // Arcade palette (styles.css "Arcade skin"); read through cssVar so a retune carries over
  const C = {
    bg: ['--arc-bg', '#0c0b0e'],
    grid: ['--arc-grid', '#17161b'],
    card: ['--arc-card', '#141318'],
    card2: ['--arc-card-2', '#1b1a20'],
    edge: ['--arc-edge', '#2c2b32'],
    edge2: ['--arc-edge-2', '#3b3a42'],
    ink: ['--arc-ink', '#f1ede4'],
    ink2: ['--arc-ink-2', '#c9c3b7'],
    dim: ['--arc-dim', '#9a9488'],
    gold: ['--arc-gold', '#f2b233'],
    goldInk: ['--arc-gold-ink', '#120d02'],
  };
  const MEDALS = [
    { edge: '#f2b233', tag: '#f2b233', tagInk: '#120d02', wash: 'rgba(242, 178, 51, 0.10)' },
    { edge: '#c9ced8', tag: '#d5d9e2', tagInk: '#121318', wash: 'rgba(203, 213, 225, 0.06)' },
    { edge: '#c27a3e', tag: '#d08a4c', tagInk: '#170b02', wash: 'rgba(205, 127, 50, 0.07)' },
  ];
  const GOOD = '#4ade80';
  const BAD = '#ff8080';

  const d = () => chartShot.draw;
  const col = k => d().cssVar(C[k][0], C[k][1]);
  const font = () => d().cssVar('--font', 'Inter, system-ui, sans-serif');
  const mono = () => d().cssVar('--mono', 'ui-monospace, monospace');
  const px = () => `'Pixelify Sans', ${mono()}`;

  // Token metadata is whatever the deployer wrote: it only ever reaches fillText here, never HTML
  function label(t) {
    return { name: String(t.name || t.symbol || 'Token'), symbol: String(t.symbol || '').replace(/^\$/, '') };
  }

  function fmtPct(v) {
    const n = Number(v);
    const a = Math.abs(n);
    const s = a.toLocaleString('en-US', { minimumFractionDigits: a >= 100 ? 0 : 1, maximumFractionDigits: a >= 100 ? 0 : 1 });
    return `${n >= 0 ? '+' : '-'}${s}%`;
  }

  function fmtMcap(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return null;
    if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
    return `$${n.toFixed(0)}`;
  }

  // How each ranking's figure is written and coloured. tone: 'sign' greens a gain and reds a loss.
  const METRICS = {
    dh: { unit: 'DH score', fmt: v => Number(v).toFixed(1), tone: 'gold' },
    ath: { unit: 'ATH since listing', fmt: fmtPct, tone: 'sign' },
    now: { unit: 'Now since listing', fmt: fmtPct, tone: 'sign' },
    vssol: { unit: 'vs SOL, 24h', fmt: fmtPct, tone: 'sign' },
    held: { unit: 'Held 3mo+', fmt: v => `${Math.round(Number(v))}%`, tone: 'gold' },
    holders: { unit: 'Holders', fmt: v => Math.round(Number(v)).toLocaleString('en-US'), tone: 'ink' },
    mcap: { unit: 'Market cap', fmt: v => fmtMcap(v) || '--', tone: 'ink' },
    change24h: { unit: '24h change', fmt: fmtPct, tone: 'sign' },
  };

  function metric(key) {
    return METRICS[key] || { unit: '', fmt: v => String(v), tone: 'ink' };
  }

  function valueInk(m, v) {
    if (m.tone === 'sign') return Number(v) >= 0 ? GOOD : BAD;
    if (m.tone === 'gold') return col('gold');
    return col('ink');
  }

  // Through the image proxy with CORS so the canvas stays exportable (see chartShot.tokenLogo)
  async function logoOf(t) {
    const raw = t.logoUri || t.logoURI || '';
    const src = raw && typeof utils !== 'undefined' && utils.proxyImageUrl ? utils.proxyImageUrl(raw) : null;
    if (!src) return null;
    const img = await d().loadImage(src, !src.startsWith('data:'));
    return img && img.naturalWidth > 0 ? img : null;
  }

  // The pixel face is a web font: a canvas draws with a fallback until it has loaded, so wait for
  // it (briefly; a slow font load still gets an image, in the mono fallback).
  function fontsReady() {
    if (typeof document === 'undefined' || !document.fonts || !document.fonts.load) return Promise.resolve();
    const load = Promise.all([
      document.fonts.load("400 20px 'Pixelify Sans'"),
      document.fonts.load("700 20px 'Pixelify Sans'"),
    ]).catch(() => {});
    return Promise.race([load, new Promise(r => setTimeout(r, 2500))]);
  }

  // A square block with a hard offset shadow, the Arcade card
  function block(ctx, x, y, w, h, { fill, edge, lw = 2, shadow = 6 }) {
    if (shadow) {
      ctx.fillStyle = '#000';
      ctx.fillRect(x + shadow, y + shadow, w, h);
    }
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = lw;
      ctx.strokeRect(x + lw / 2, y + lw / 2, w - lw, h - lw);
    }
  }

  // A round logo inside a ring; the first letter on a disc when there is no logo
  function avatar(ctx, img, t, cx, cy, r, ring, ringW, glow) {
    ctx.save();
    if (glow) { ctx.shadowColor = glow; ctx.shadowBlur = r * 0.8; }
    ctx.beginPath();
    ctx.arc(cx, cy, r + ringW, 0, Math.PI * 2);
    ctx.fillStyle = ring;
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = col('card2');
    ctx.fill();
    if (img) {
      ctx.clip();
      ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
    } else {
      const { name, symbol } = label(t);
      ctx.fillStyle = col('ink2');
      ctx.font = `700 ${Math.round(r * 0.9)}px ${font()}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText((symbol || name || '?').slice(0, 1).toUpperCase(), cx, cy + r * 0.04);
    }
    ctx.restore();
  }

  // Pixel text with letter spacing (canvas letterSpacing where supported, plain otherwise)
  function pxText(ctx, text, x, y, size, { weight = 400, color, align = 'left', spacing = 0.08 } = {}) {
    ctx.font = `${weight} ${size}px ${px()}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    const has = 'letterSpacing' in ctx;
    if (has) ctx.letterSpacing = `${(size * spacing).toFixed(1)}px`;
    ctx.fillText(text, x, y);
    const w = ctx.measureText(text).width;
    if (has) ctx.letterSpacing = '0px';
    return w;
  }

  function pxWidth(ctx, text, size, spacing = 0.08, weight = 400) {
    ctx.font = `${weight} ${size}px ${px()}`;
    const has = 'letterSpacing' in ctx;
    if (has) ctx.letterSpacing = `${(size * spacing).toFixed(1)}px`;
    const w = ctx.measureText(text).width;
    if (has) ctx.letterSpacing = '0px';
    return w;
  }

  // A figure in the pixel face. A pixel % reads as a Z at a glance, so a trailing % is set
  // in Inter beside it. Returns the width drawn.
  function figure(ctx, text, x, y, size, { color, align = 'left', glow = 0 }) {
    const pct = text.endsWith('%');
    const body = pct ? text.slice(0, -1) : text;
    const bodyW = pxWidth(ctx, body, size, 0.02, 700);
    ctx.font = `800 ${Math.round(size * 0.8)}px ${font()}`;
    const pctW = pct ? ctx.measureText('%').width + size * 0.08 : 0;
    const w = bodyW + pctW;
    const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    ctx.save();
    if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
    pxText(ctx, body, left, y, size, { weight: 700, color, spacing: 0.02 });
    if (pct) {
      ctx.font = `800 ${Math.round(size * 0.8)}px ${font()}`;
      ctx.textAlign = 'left';
      ctx.fillText('%', left + bodyW + size * 0.08, y);
    }
    ctx.restore();
    return w;
  }

  function background(ctx) {
    ctx.fillStyle = col('bg');
    ctx.fillRect(0, 0, W, H);
    // The page's 32px square grid
    ctx.strokeStyle = col('grid');
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 32) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); }
    for (let y = 0; y <= H; y += 32) { ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); }
    ctx.stroke();
    // A gold glow behind the podium
    const glow = ctx.createRadialGradient(W / 2, 230, 0, W / 2, 230, 520);
    glow.addColorStop(0, 'rgba(242, 178, 51, 0.13)');
    glow.addColorStop(1, 'rgba(242, 178, 51, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = col('edge2');
    ctx.lineWidth = 2;
    ctx.strokeRect(13, 13, W - 26, H - 26);
  }

  // Brand top left, the list tag top right, and the title: "TOP 10" big, "BY <RANKING>" quieter
  function header(ctx, brandImg, { count, rankLabel, asc, scope }) {
    const by = 52;
    let x = X0;
    if (brandImg) { ctx.drawImage(brandImg, x, by - 16, 32, 32); x += 44; }
    ctx.textBaseline = 'middle';
    pxText(ctx, 'HOLDEX', x, by + 1, 22, { weight: 700, color: col('ink'), spacing: 0.16 });

    if (scope) {
      const text = scope.toUpperCase();
      const w = pxWidth(ctx, text, 13, 0.12) + 28;
      const h = 32;
      block(ctx, W - X0 - w, by - h / 2, w, h, { fill: col('card'), edge: col('edge2'), shadow: 3 });
      ctx.textBaseline = 'middle';
      pxText(ctx, text, W - X0 - 14, by + 1, 13, { color: col('ink2'), align: 'right', spacing: 0.12 });
    }

    const ty = 112;
    ctx.textBaseline = 'alphabetic';
    const head = `${asc ? 'BOTTOM' : 'TOP'} ${count}`;
    const hw = pxText(ctx, head, X0, ty, 44, { weight: 700, color: col('gold'), spacing: 0.06 });
    if (rankLabel) {
      pxText(ctx, `BY ${rankLabel.toUpperCase()}`, X0 + hw + 18, ty, 18, { color: col('dim'), spacing: 0.12 });
    }
  }

  function footer(ctx, note) {
    const fy = H - 34;
    ctx.textBaseline = 'middle';
    ctx.font = `500 14px ${font()}`;
    ctx.fillStyle = col('dim');
    ctx.textAlign = 'left';
    const when = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    ctx.fillText(note ? `${when} · ${note}` : when, X0, fy);
    ctx.textAlign = 'right';
    ctx.fillText(`Holder analytics for Solana tokens · ${d().SITE}`, W - X0, fy);
  }

  // The top three: #2 left, #1 in the middle (raised, gold, lit), #3 right
  function drawPodium(ctx, list, logos, m, key) {
    const { fitText } = d();
    const gap = 24;
    const w = (INNER - gap * 2) / 3;
    const bottom = 384;
    const order = [1, 0, 2];
    order.forEach((i, slot) => {
      const t = list[i];
      if (!t) return;
      const rank = i + 1;
      const first = rank === 1;
      const md = MEDALS[i];
      const x = X0 + slot * (w + gap);
      const top = first ? 140 : 160;
      const h = bottom - top;
      const cx = x + w / 2;

      if (first) {
        ctx.save();
        ctx.shadowColor = 'rgba(242, 178, 51, 0.35)';
        ctx.shadowBlur = 40;
        ctx.fillStyle = col('card');
        ctx.fillRect(x, top, w, h);
        ctx.restore();
      }
      block(ctx, x, top, w, h, { fill: col('card'), edge: md.edge, lw: first ? 3 : 2 });
      ctx.fillStyle = md.wash;
      ctx.fillRect(x + 3, top + 3, w - 6, h - 6);

      // Rank tag in the top left corner
      const tag = 40;
      ctx.fillStyle = md.tag;
      ctx.fillRect(x, top, tag, tag);
      ctx.textBaseline = 'middle';
      pxText(ctx, String(rank), x + tag / 2 + 1, top + tag / 2 + 1, 22, { weight: 700, color: md.tagInk, align: 'center', spacing: 0 });

      const r = first ? 42 : 36;
      const cy = top + 28 + r;
      avatar(ctx, logos[i], t, cx, cy, r, md.edge, first ? 4 : 3, first ? 'rgba(242, 178, 51, 0.5)' : null);

      const { name, symbol } = label(t);
      let y = cy + r + (first ? 34 : 32);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = col('ink');
      ctx.font = `800 ${first ? 26 : 23}px ${font()}`;
      ctx.fillText(fitText(ctx, name, w - 40), cx, y);
      const mc = key !== 'mcap' ? fmtMcap(t.marketCap) : null;
      const sub = [symbol ? `$${symbol}` : '', mc ? `MC ${mc}` : ''].filter(Boolean).join('  ·  ');
      if (sub) {
        y += 22;
        ctx.font = `500 14px ${mono()}`;
        ctx.fillStyle = col('dim');
        ctx.fillText(fitText(ctx, sub, w - 40), cx, y);
      }

      // The figure it is ranked by, big, with what it is underneath
      const v = t._v;
      const ink = valueInk(m, v);
      let size = first ? 40 : 34;
      const text = m.fmt(v);
      while (size > 18 && pxWidth(ctx, text, size, 0.02, 700) > w - 40) size -= 2;
      ctx.textBaseline = 'alphabetic';
      figure(ctx, text, cx, bottom - 34, size, { color: ink, align: 'center', glow: first ? 18 : 10 });
      pxText(ctx, m.unit.toUpperCase(), cx, bottom - 14, 11, { color: col('dim'), align: 'center', spacing: 0.12 });
    });
  }

  // Ranks 4-10 in two columns of four rows; the last slot points at the full board
  function drawRows(ctx, list, logos, m, more) {
    const { fitText } = d();
    const top = 404;
    const rowH = 48;
    const gapY = 8;
    const gapX = 24;
    const w = (INNER - gapX) / 2;
    const rest = list.slice(3);
    const slots = rest.length + (more ? 1 : 0);
    for (let s = 0; s < Math.min(slots, 8); s++) {
      const c = s < 4 ? 0 : 1;
      const x = X0 + c * (w + gapX);
      const y = top + (s % 4) * (rowH + gapY);
      if (s >= rest.length) {
        // A pointer to the rest of the board
        ctx.setLineDash([6, 5]);
        ctx.strokeStyle = 'rgba(242, 178, 51, 0.55)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, w - 2, rowH - 2);
        ctx.setLineDash([]);
        ctx.textBaseline = 'middle';
        pxText(ctx, `+${more} MORE ON ${d().SITE.toUpperCase()}`, x + w / 2, y + rowH / 2 + 1, 13, { color: col('gold'), align: 'center', spacing: 0.12 });
        continue;
      }
      const t = rest[s];
      const i = s + 3;
      block(ctx, x, y, w, rowH, { fill: col('card'), edge: col('edge'), shadow: 3 });
      ctx.textBaseline = 'middle';
      const cy = y + rowH / 2;
      pxText(ctx, String(i + 1), x + 30, cy + 1, 16, { weight: 700, color: col('dim'), align: 'center', spacing: 0 });
      const r = 15;
      avatar(ctx, logos[i], t, x + 70, cy, r, col('edge2'), 2, null);

      const v = t._v;
      const val = m.fmt(v);
      const right = x + w - 18;
      const vw = figure(ctx, val, right, cy + 1, 20, { color: valueInk(m, v), align: 'right' });

      const { name, symbol } = label(t);
      const tx = x + 70 + r + 14;
      const room = right - vw - 20 - tx;
      ctx.textAlign = 'left';
      ctx.font = `700 18px ${font()}`;
      ctx.fillStyle = col('ink');
      const nm = fitText(ctx, name, room);
      ctx.fillText(nm, tx, cy + 1);
      if (symbol) {
        const nw = ctx.measureText(nm).width;
        ctx.font = `500 13px ${mono()}`;
        if (room - nw - 10 > 40) {
          ctx.fillStyle = col('dim');
          ctx.fillText(fitText(ctx, `$${symbol}`, room - nw - 10), tx + nw + 10, cy + 2);
        }
      }
    }
  }

  /**
   * Draw the share image.
   * @param {object} spec
   * @param {object[]} spec.list the ranked tokens, best first (only those with a figure)
   * @param {string} spec.key what they are ranked by (a homeBoard lens or column key)
   * @param {string} spec.rankLabel how the title names it ("Diamond Hands")
   * @param {boolean} [spec.asc] ranked lowest first
   * @param {string} [spec.scope] the list and filters ("Tech · $1M - $10M")
   * @param {string} [spec.note] footer note after the date
   * @param {number} [scale] output pixels per layout pixel
   * @returns {Promise<HTMLCanvasElement>}
   */
  async function render(spec, scale = 2) {
    const m = metric(spec.key);
    const top = spec.list.slice(0, 10);
    const more = Math.max(0, spec.list.length - top.length);
    const [brand, ...logos] = await Promise.all([
      d().loadImage(d().BRAND_ICON, false),
      ...top.map(logoOf),
      fontsReady(),
    ]);
    const c = document.createElement('canvas');
    c.width = W * scale;
    c.height = H * scale;
    const ctx = c.getContext('2d');
    ctx.scale(scale, scale);
    background(ctx);
    header(ctx, brand, { count: top.length, rankLabel: spec.rankLabel, asc: !!spec.asc, scope: spec.scope });
    drawPodium(ctx, top, logos, m, spec.key);
    drawRows(ctx, top, logos, m, more);
    footer(ctx, spec.note || '');
    return c;
  }

  function toBlob(canvas) {
    return new Promise((resolve, reject) =>
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not export the image'))), 'image/png'));
  }

  const SHARE_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>';

  /**
   * The share dialog: a preview of the image with copy, download and (phones) native share.
   * @param {object} spec as for render()
   * @param {HTMLElement} [opener] gets focus back on close
   */
  function open(spec, opener) {
    const n = Math.min(10, spec.list.length);
    const title = `${spec.asc ? 'Bottom' : 'Top'} ${n} by ${spec.rankLabel}`;
    let canFiles = false;
    try {
      canFiles = !!(navigator.canShare && typeof File !== 'undefined' &&
        navigator.canShare({ files: [new File([''], 'b.png', { type: 'image/png' })] }));
    } catch { canFiles = false; }

    const overlay = document.createElement('div');
    overlay.className = 'kotp-share-overlay';
    overlay.innerHTML = `
      <div class="kotp-share-panel board-share-panel" role="dialog" aria-modal="true" aria-labelledby="board-share-title">
        <div class="kotp-share-head">
          <h2 id="board-share-title"></h2>
          <button type="button" class="kotp-share-close" aria-label="Close">&times;</button>
        </div>
        <div class="kotp-share-preview" aria-live="polite"><span class="kotp-share-loading">Drawing the image…</span></div>
        <div class="kotp-share-actions">
          <button type="button" class="kotp-share-action primary" data-act="copy">${chartShot.ICONS.copy}<span>Copy image</span></button>
          <button type="button" class="kotp-share-action" data-act="download">${chartShot.ICONS.download}<span>Download</span></button>
          ${canFiles ? `<button type="button" class="kotp-share-action" data-act="native">${SHARE_ICON}<span>Share…</span></button>` : ''}
        </div>
      </div>`;
    // The ranking label is ours, but set it as text all the same
    overlay.querySelector('#board-share-title').textContent = `Share the ${title}`;
    document.body.appendChild(overlay);
    document.body.classList.add('kotp-share-open');

    const preview = overlay.querySelector('.kotp-share-preview');
    const who = { name: `top${n}`, symbol: '' };
    const kind = `by-${spec.key}`;
    const drawing = render(spec).then(c => {
      c.className = 'kotp-share-canvas';
      c.setAttribute('role', 'img');
      c.setAttribute('aria-label', title);
      preview.innerHTML = '';
      preview.appendChild(c);
      return c;
    });
    drawing.catch(err => {
      console.warn('[boardShot] share image failed:', err);
      preview.innerHTML = '<span class="kotp-share-loading">Could not draw the image</span>';
    });
    const make = () => drawing.then(toBlob);

    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const close = () => {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      document.body.classList.remove('kotp-share-open');
      if (opener) opener.focus();
    };
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) return close();
      const b = e.target.closest('button');
      if (!b) return;
      if (b.classList.contains('kotp-share-close')) return close();
      const what = 'Leaderboard image';
      if (b.dataset.act === 'copy') chartShot.copy(make, kind, { what, token: who });
      else if (b.dataset.act === 'download') chartShot.download(make, kind, { what, token: who });
      else if (b.dataset.act === 'native') {
        make().then(blob => {
          const file = new File([blob], chartShot.filename(kind, who), { type: 'image/png' });
          return navigator.share({ files: [file], title: `HolDEX: ${title}`, url: 'https://holdex.live' });
        }).catch(err => {
          if (err && err.name === 'AbortError') return;
          console.warn('[boardShot] share failed:', err && err.message);
          if (typeof toast !== 'undefined') toast.error('Could not share the image');
        });
      }
    });
    document.addEventListener('keydown', onKey);
    overlay.querySelector('[data-act="copy"]').focus();
  }

  return { render, open, toBlob, W, H, _test: { fmtPct, fmtMcap, metric } };
})();
