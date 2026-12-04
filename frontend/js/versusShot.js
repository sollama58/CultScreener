// vs SOL share image: the best 24h performers against SOL, as a Top 3 podium or a Top 10
// leaderboard, with SOL and BTC's own 24h move on a strip under the header. Drawn on a canvas
// in the style of the King of the Pill image (kotpShot.js), with chartShot.js's drawing, copy and
// download helpers, and opened from the vs SOL/BTC tab's Share button (versus.js).
// It replaced an html2canvas capture of an off-screen card (2026-12), which pulled a library from
// a CDN on every share and came out as a small 520px card with emoji medals.
const versusShot = (() => {
  const W = 1200;
  const H = 675;
  const MEDALS = [
    { fill: 'rgba(245, 158, 11, 0.16)', stroke: 'rgba(245, 158, 11, 0.75)', ink: '#fde68a', a: '#fde68a', b: '#b45309' },
    { fill: 'rgba(203, 213, 225, 0.10)', stroke: 'rgba(203, 213, 225, 0.6)', ink: '#e2e8f0', a: '#f8fafc', b: '#64748b' },
    { fill: 'rgba(217, 119, 6, 0.10)', stroke: 'rgba(205, 127, 50, 0.65)', ink: '#f2b27a', a: '#f6c08f', b: '#7c2d12' },
  ];
  const GREEN = 'rgba(34, 197, 94, ';
  const RED = 'rgba(239, 68, 68, ';

  const d = () => chartShot.draw;
  const font = () => d().cssVar('--font', 'Inter, system-ui, sans-serif');
  const mono = () => d().cssVar('--mono', 'ui-monospace, monospace');

  // Token metadata is whatever the deployer wrote: it only ever reaches fillText here, never HTML
  function label(t) {
    return { name: String(t.name || t.symbol || 'Token'), symbol: String(t.symbol || '').replace(/^\$/, '') };
  }

  // +12.34%, +123.4%, +1,234%: three significant-ish figures so a pump doesn't overflow its slot
  function fmtPct(v) {
    if (v == null || !Number.isFinite(Number(v))) return '--';
    const n = Number(v);
    const a = Math.abs(n);
    const digits = a >= 1000 ? 0 : a >= 100 ? 1 : 2;
    const s = a.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return `${n >= 0 ? '+' : '-'}${s}%`;
  }

  function fmtUsd(v, digits) {
    if (v == null || !Number.isFinite(Number(v))) return '--';
    return '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function fmtMcap(v) {
    if (v == null || !Number.isFinite(Number(v)) || Number(v) <= 0) return null;
    const n = Number(v);
    if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
    return `$${n.toFixed(0)}`;
  }

  const tone = (v, a) => (v == null ? `rgba(255, 255, 255, ${a})` : (v >= 0 ? GREEN : RED) + a + ')');
  const ink = v => (v == null ? d().cssVar('--muted', '#868da0')
    : v >= 0 ? d().cssVar('--good-ink', '#4ade80') : d().cssVar('--bad-ink', '#ff8080'));

  // Through the image proxy with CORS so the canvas stays exportable (see chartShot.tokenLogo)
  async function logoOf(t) {
    const raw = t.logoUri || t.logoURI || '';
    const src = raw && typeof utils !== 'undefined' && utils.proxyImageUrl ? utils.proxyImageUrl(raw) : null;
    if (!src) return null;
    const img = await d().loadImage(src, !src.startsWith('data:'));
    return img && img.naturalWidth > 0 ? img : null;
  }

  // A round logo inside a ring; the first letter on a disc when there is no logo
  function avatar(ctx, img, t, cx, cy, r, ring, ringW, glow) {
    ctx.save();
    if (glow) { ctx.shadowColor = glow; ctx.shadowBlur = r * 0.7; }
    ctx.beginPath();
    ctx.arc(cx, cy, r + ringW, 0, Math.PI * 2);
    ctx.fillStyle = ring;
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = d().cssVar('--surface-2', '#171a23');
    ctx.fill();
    if (img) {
      ctx.clip();
      ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
    } else {
      const { name, symbol } = label(t);
      ctx.fillStyle = d().cssVar('--ink-2', '#aab1c2');
      ctx.font = `700 ${Math.round(r * 0.9)}px ${font()}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText((symbol || name || '?').slice(0, 1).toUpperCase(), cx, cy + r * 0.04);
    }
    ctx.restore();
  }

  function metalFill(ctx, x, y, w, h, m) {
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, m.a);
    g.addColorStop(1, m.b);
    return g;
  }

  // A rank disc: metal for 1-3, quiet glass after that
  function rankBadge(ctx, rank, cx, cy, r) {
    const m = MEDALS[rank - 1];
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    if (m) {
      ctx.shadowColor = m.stroke;
      ctx.shadowBlur = r * 0.8;
      ctx.fillStyle = metalFill(ctx, cx - r, cy - r, r * 2, r * 2, m);
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    }
    ctx.fill();
    ctx.shadowBlur = 0;
    if (!m) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.fillStyle = m ? '#1a1205' : d().cssVar('--ink-2', '#aab1c2');
    ctx.font = `800 ${Math.round(r * (rank >= 10 ? 0.85 : 1.0))}px ${font()}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(rank), cx, cy + 1);
    ctx.restore();
  }

  // A rounded pill; returns its width. align 'left' puts its left edge on x, 'right' its right edge
  function chip(ctx, text, x, y, { size = 15, weight = 700, fill, stroke, color, padX = 12, h = 30, align = 'left', face }) {
    ctx.font = `${weight} ${size}px ${face || font()}`;
    const w = ctx.measureText(text).width + padX * 2;
    const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    ctx.fillStyle = fill;
    d().roundRect(ctx, left, y, w, h, h / 2);
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, left + padX, y + h / 2 + 1);
    return w;
  }

  function background(ctx) {
    const { cssVar, roundRect } = d();
    ctx.fillStyle = cssVar('--page', '#07080c');
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W * 0.5, H * 0.18, 0, W * 0.5, H * 0.18, W * 0.62);
    glow.addColorStop(0, 'rgba(34, 197, 94, 0.15)');
    glow.addColorStop(1, 'rgba(34, 197, 94, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    const brand = ctx.createRadialGradient(W * 0.06, H, 0, W * 0.06, H, W * 0.6);
    brand.addColorStop(0, 'rgba(150, 58, 24, 0.18)');
    brand.addColorStop(1, 'rgba(150, 58, 24, 0)');
    ctx.fillStyle = brand;
    ctx.fillRect(0, 0, W, H);
    // A faint chart grid, so the empty space reads as a trading screen rather than a flat fill
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.025)';
    ctx.lineWidth = 1;
    for (let x = 60; x < W; x += 60) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); ctx.stroke(); }
    for (let y = 45; y < H; y += 60) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke(); }
    ctx.restore();
    const frame = ctx.createLinearGradient(0, 0, W, H);
    frame.addColorStop(0, 'rgba(74, 222, 128, 0.45)');
    frame.addColorStop(0.5, 'rgba(74, 222, 128, 0.12)');
    frame.addColorStop(1, 'rgba(173, 74, 34, 0.4)');
    ctx.strokeStyle = frame;
    ctx.lineWidth = 2;
    roundRect(ctx, 14, 14, W - 28, H - 28, 22);
    ctx.stroke();
  }

  function header(ctx, brandImg, n) {
    const { cssVar, SITE } = d();
    const by = 64;
    if (brandImg) ctx.drawImage(brandImg, 48, by - 20, 40, 40);
    ctx.font = `700 24px ${font()}`;
    const siteW = ctx.measureText(SITE).width;
    const grad = ctx.createLinearGradient(100, 0, 100 + siteW, 0);
    grad.addColorStop(0, cssVar('--brand-a', '#963a18'));
    grad.addColorStop(1, cssVar('--brand-b', '#ad4a22'));
    ctx.fillStyle = grad;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(SITE, 100, by);

    // Title, centred: "TOP 3 vs SOL" with the count in green
    ctx.textBaseline = 'alphabetic';
    ctx.font = `900 40px ${font()}`;
    const a = `TOP ${n} `;
    const b = 'vs SOL';
    const aw = ctx.measureText(a).width;
    const bw = ctx.measureText(b).width;
    let x = W / 2 - (aw + bw) / 2;
    ctx.fillStyle = cssVar('--ink', '#f3f5fa');
    ctx.fillText(a, x, by + 14);
    x += aw;
    const g = ctx.createLinearGradient(x, 0, x + bw, 0);
    g.addColorStop(0, '#86efac');
    g.addColorStop(1, '#22c55e');
    ctx.fillStyle = g;
    ctx.fillText(b, x, by + 14);

    // "24H" tag, top right
    chip(ctx, '24H PERFORMANCE', W - 48, by - 17, {
      size: 14, weight: 800, fill: 'rgba(34, 197, 94, 0.12)', stroke: 'rgba(74, 222, 128, 0.5)',
      color: '#bbf7d0', padX: 14, h: 34, align: 'right',
    });
  }

  // SOL and BTC's own 24h move, one strip under the header
  function benchmarks(ctx, bm, y) {
    const { cssVar, roundRect } = d();
    const sol = bm?.sol || {};
    const btc = bm?.btc || {};
    const items = [
      { k: 'SOL', price: fmtUsd(sol.price, 2), pct: sol.priceChange24h },
      { k: 'BTC', price: fmtUsd(btc.price, 0), pct: btc.priceChange24h },
    ];
    const w = 300;
    const h = 38;
    const gap = 16;
    let x = W / 2 - (w * 2 + gap) / 2;
    for (const it of items) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
      roundRect(ctx, x, y, w, h, h / 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.font = `800 14px ${font()}`;
      ctx.fillStyle = cssVar('--muted', '#868da0');
      ctx.fillText(it.k, x + 18, y + h / 2 + 1);
      ctx.font = `600 15px ${mono()}`;
      ctx.fillStyle = cssVar('--ink', '#f3f5fa');
      ctx.fillText(it.price, x + 60, y + h / 2 + 1);
      ctx.textAlign = 'right';
      ctx.font = `700 15px ${mono()}`;
      ctx.fillStyle = ink(it.pct);
      ctx.fillText(`${fmtPct(it.pct)} 24h`, x + w - 18, y + h / 2 + 1);
      x += w + gap;
    }
  }

  function footer(ctx) {
    const { cssVar, SITE } = d();
    const fy = H - 42;
    ctx.font = `500 14px ${font()}`;
    ctx.fillStyle = cssVar('--muted', '#868da0');
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const when = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    ctx.fillText(`${when} · vs SOL = token's 24h change minus SOL's`, 48, fy);
    ctx.textAlign = 'right';
    ctx.fillText(`Holder analytics for Solana tokens · ${SITE}`, W - 48, fy);
  }

  // Top 3: three cards, the winner in the middle, taller and lit
  function drawPodium(ctx, list, logos) {
    const { cssVar, fitText, roundRect } = d();
    const bottom = 600;
    const slots = [
      list[1] && { t: list[1], img: logos[1], rank: 2, cx: W / 2 - 370, w: 330, top: 256 },
      list[0] && { t: list[0], img: logos[0], rank: 1, cx: W / 2, w: 370, top: 222 },
      list[2] && { t: list[2], img: logos[2], rank: 3, cx: W / 2 + 370, w: 330, top: 272 },
    ].filter(Boolean);

    for (const s of slots) {
      const m = MEDALS[s.rank - 1];
      const first = s.rank === 1;
      const x = s.cx - s.w / 2;
      const h = bottom - s.top;
      // Card
      ctx.save();
      if (first) { ctx.shadowColor = 'rgba(245, 158, 11, 0.35)'; ctx.shadowBlur = 40; }
      const g = ctx.createLinearGradient(0, s.top, 0, bottom);
      g.addColorStop(0, m.fill);
      g.addColorStop(1, 'rgba(255, 255, 255, 0.015)');
      ctx.fillStyle = cssVar('--surface-solid', '#11131a');
      roundRect(ctx, x, s.top, s.w, h, 20);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = g;
      roundRect(ctx, x, s.top, s.w, h, 20);
      ctx.fill();
      ctx.strokeStyle = m.stroke;
      ctx.lineWidth = first ? 2 : 1.5;
      ctx.stroke();

      // Rank disc straddling the top edge
      rankBadge(ctx, s.rank, s.cx, s.top, first ? 22 : 19);

      // Logo, name, ticker
      const r = first ? 46 : 38;
      const cy = s.top + 36 + r;
      avatar(ctx, s.img, s.t, s.cx, cy, r, metalFill(ctx, s.cx - r, cy - r, r * 2, r * 2, m), first ? 4 : 3,
        first ? 'rgba(245, 158, 11, 0.5)' : null);
      const { name, symbol } = label(s.t);
      let y = cy + r + (first ? 40 : 36);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = cssVar('--ink', '#f3f5fa');
      ctx.font = `800 ${first ? 30 : 25}px ${font()}`;
      ctx.fillText(fitText(ctx, name, s.w - 40), s.cx, y);
      const mc = fmtMcap(s.t.marketCap);
      const sub = [symbol ? `$${symbol}` : '', mc ? `MC ${mc}` : ''].filter(Boolean).join('  ·  ');
      if (sub) {
        y += first ? 28 : 25;
        ctx.font = `600 ${first ? 17 : 15}px ${mono()}`;
        ctx.fillStyle = cssVar('--muted', '#868da0');
        ctx.fillText(fitText(ctx, sub, s.w - 40), s.cx, y);
      }

      // The number: vs SOL, big
      const v = s.t._vsSol;
      y += first ? 64 : 56;
      ctx.save();
      ctx.shadowColor = tone(v, 0.45);
      ctx.shadowBlur = 24;
      ctx.font = `900 ${first ? 52 : 42}px ${font()}`;
      ctx.fillStyle = ink(v);
      ctx.fillText(fitText(ctx, fmtPct(v), s.w - 30), s.cx, y);
      ctx.restore();
      y += first ? 26 : 22;
      ctx.font = `700 ${first ? 15 : 13}px ${font()}`;
      ctx.fillStyle = cssVar('--ink-2', '#aab1c2');
      ctx.fillText('VS SOL', s.cx, y);

      // 24h and vs BTC chips, along the bottom of the card
      const chips = [
        { text: `24h ${fmtPct(s.t.priceChange24h)}`, v: s.t.priceChange24h },
        { text: `vs BTC ${fmtPct(s.t._vsBtc)}`, v: s.t._vsBtc },
      ];
      const size = first ? 15 : 13;
      ctx.font = `700 ${size}px ${mono()}`;
      const widths = chips.map(c => ctx.measureText(c.text).width + 20);
      const gap = 8;
      let cx = s.cx - (widths[0] + widths[1] + gap) / 2;
      const chipY = bottom - (first ? 50 : 44);
      chips.forEach((c, i) => {
        chip(ctx, c.text, cx, chipY, {
          size, face: mono(), fill: tone(c.v, 0.1), stroke: tone(c.v, 0.35), color: ink(c.v), padX: 10, h: first ? 30 : 28,
        });
        cx += widths[i] + gap;
      });
    }
  }

  // Top 10: two columns of five rows, each with a bar for its share of the leader's gain
  function drawBoard(ctx, list, logos) {
    const { cssVar, fitText, roundRect } = d();
    const top = 172;
    const rowH = 76;
    const gapY = 10;
    const colW = 540;
    const gapX = 24;
    const x0 = (W - colW * 2 - gapX) / 2;
    const max = Math.max(...list.map(t => Math.abs(t._vsSol || 0)), 1e-9);

    list.forEach((t, i) => {
      const rank = i + 1;
      const col = i < 5 ? 0 : 1;
      const row = i % 5;
      const x = x0 + col * (colW + gapX);
      const y = top + row * (rowH + gapY);
      const m = MEDALS[i];
      const v = t._vsSol;

      ctx.fillStyle = m ? m.fill : 'rgba(255, 255, 255, 0.03)';
      roundRect(ctx, x, y, colW, rowH, 16);
      ctx.fill();
      ctx.strokeStyle = m ? m.stroke : 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = m ? 1.5 : 1;
      ctx.stroke();

      // Strength bar under the row content, from the left edge
      const barW = Math.max(6, (colW - 32) * Math.min(1, Math.abs(v || 0) / max));
      ctx.fillStyle = tone(v, 0.5);
      roundRect(ctx, x + 16, y + rowH - 9, barW, 3, 1.5);
      ctx.fill();

      rankBadge(ctx, rank, x + 34, y + rowH / 2 - 2, 17);
      const r = 22;
      const lx = x + 82;
      const ly = y + rowH / 2 - 2;
      avatar(ctx, logos[i], t, lx, ly, r, m ? metalFill(ctx, lx - r, ly - r, r * 2, r * 2, m) : 'rgba(255, 255, 255, 0.14)', 2, null);

      // Numbers first, so the name gets whatever room is left
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'right';
      const right = x + colW - 20;
      ctx.font = `900 28px ${font()}`;
      ctx.fillStyle = ink(v);
      const big = fmtPct(v);
      ctx.fillText(big, right, y + 38);
      const bigW = ctx.measureText(big).width;
      ctx.font = `600 13px ${mono()}`;
      ctx.fillStyle = cssVar('--muted', '#868da0');
      ctx.fillText(`vs SOL · 24h ${fmtPct(t.priceChange24h)}`, right, y + 58);

      const { name, symbol } = label(t);
      const tx = lx + r + 14;
      const room = right - Math.max(bigW, 190) - 16 - tx;
      ctx.textAlign = 'left';
      ctx.font = `800 20px ${font()}`;
      ctx.fillStyle = cssVar('--ink', '#f3f5fa');
      ctx.fillText(fitText(ctx, name, room), tx, y + 36);
      const mc = fmtMcap(t.marketCap);
      const sub = [symbol ? `$${symbol}` : '', mc ? `MC ${mc}` : ''].filter(Boolean).join(' · ');
      if (sub) {
        ctx.font = `600 13px ${mono()}`;
        ctx.fillStyle = cssVar('--muted', '#868da0');
        ctx.fillText(fitText(ctx, sub, room), tx, y + 57);
      }
    });
  }

  /**
   * Draw the share image.
   * @param {object[]} list tokens best first, each with _vsSol and _vsBtc (versusPage._getTop)
   * @param {object} bm the benchmarks payload ({sol: {price, priceChange24h}, btc: {...}})
   * @param {3|10} n how many to show
   * @param {number} [scale] output pixels per layout pixel
   * @returns {Promise<HTMLCanvasElement>}
   */
  async function render(list, bm, n = 3, scale = 2) {
    const top = list.slice(0, n === 10 ? 10 : 3);
    const [brand, ...logos] = await Promise.all([d().loadImage(d().BRAND_ICON, false), ...top.map(logoOf)]);
    const c = document.createElement('canvas');
    c.width = W * scale;
    c.height = H * scale;
    const ctx = c.getContext('2d');
    ctx.scale(scale, scale);
    background(ctx);
    header(ctx, brand, top.length);
    benchmarks(ctx, bm, 108);
    if (n === 10) drawBoard(ctx, top, logos);
    else drawPodium(ctx, top, logos);
    footer(ctx);
    return c;
  }

  function toBlob(canvas) {
    return new Promise((resolve, reject) =>
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not export the image'))), 'image/png'));
  }

  return { render, toBlob, W, H, _test: { fmtPct, fmtMcap } };
})();
