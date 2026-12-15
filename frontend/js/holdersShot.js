// Holder stats share image (2026-12-15): the token page's conviction metrics (and Cultify's)
// drawn on a 1080px-wide canvas with a fixed layout, the same picture on every screen. Its
// height follows only what the token has: a young token without the 3M-1yr bars, or without
// Holder Behavior stats, gets a shorter image instead of stretched rows (about 1000px tall with
// all nine bars; owner's call, 2026-12-15, a quarter shorter than the first 1350px cut).
//
// It replaced an html2canvas screenshot of the live section, which took the size and layout of
// whatever screen it was on (two columns of tiles on a phone, four on a desktop, a different
// height each time) and drew text the page had measured with a fallback font, so long values
// ran out of their tiles ("152.76M (15.3%)" under BURNT, 2026-12). Here every box has a fixed
// place and every text is measured with the font it is drawn in, then shrunk until it fits.
//
// The values are read from the section as the page shows them (fromGraphic), so the image says
// exactly what the viewer sees, in the same colours. Uses chartShot.js's drawing helpers.
const holdersShot = (() => {
  const W = 1080;
  const P = 44;
  // Fixed row heights: the image grows or shrinks by whole rows, never by stretching them
  const TILE_H = 100;
  const TILE_GAP = 14;
  const DH_HEAD = 92;
  const DH_PITCH = 44;
  const DH_PAD = 16;
  const HB_H = 92;
  let H = 0; // set per image by render()
  const INNER = W - P * 2;

  const d = () => chartShot.draw;
  const css = (name, fallback) => d().cssVar(name, fallback);
  const font = () => css('--font', 'Inter, system-ui, sans-serif');
  const mono = () => css('--mono', 'ui-monospace, monospace');
  const palette = () => ({
    page: css('--surface-solid', '#11131a'),
    tile: css('--surface-2', '#171a23'),
    track: css('--surface-3', '#1f2330'),
    border: css('--border', 'rgba(255, 255, 255, 0.07)'),
    ink: css('--ink', '#eef0f6'),
    ink2: css('--ink-2', '#aab1c2'),
    muted: css('--muted', '#868da0'),
    brandA: css('--brand-a', '#963a18'),
    brandB: css('--brand-b', '#ad4a22'),
    brandInk: css('--brand-ink', '#c4825f'),
  });

  // The web fonts draw with a fallback until loaded: wait for them, briefly (a slow load still
  // gets an image, and every text is measured in the font it is drawn in either way)
  function fontsReady() {
    if (typeof document === 'undefined' || !document.fonts || !document.fonts.load) return Promise.resolve();
    const faces = ['400 20px Inter', '600 20px Inter', '700 20px Inter', "500 20px 'JetBrains Mono'", "600 20px 'JetBrains Mono'"];
    const load = Promise.all(faces.map(f => document.fonts.load(f))).catch(() => {});
    return Promise.race([load, new Promise(r => setTimeout(r, 2500))]);
  }

  async function firstImage(srcs) {
    for (const src of srcs || []) {
      if (!src) continue;
      const img = await d().loadImage(src, !src.startsWith('data:'));
      if (img && img.naturalWidth > 0) return img;
    }
    return null;
  }

  function setFont(ctx, weight, size, family) {
    ctx.font = `${weight} ${size}px ${family}`;
  }

  // Letter spacing where the canvas supports it (uppercase labels); plain text elsewhere
  function spacing(ctx, em, size) {
    if ('letterSpacing' in ctx) ctx.letterSpacing = em ? `${(em * size).toFixed(2)}px` : '0px';
  }

  /**
   * The largest size from `size` down to `min` at which `text` fits `maxW`; at `min` it is cut
   * with an ellipsis. Leaves ctx.font set. Returns the text to draw.
   */
  function fit(ctx, text, maxW, { weight, size, min, family, em = 0 }) {
    let s = size;
    for (;;) {
      setFont(ctx, weight, s, family);
      spacing(ctx, em, s);
      if (ctx.measureText(text).width <= maxW || s <= min) break;
      s = Math.max(min, s - 0.5);
    }
    return ctx.measureText(text).width <= maxW ? text : d().fitText(ctx, text, maxW);
  }

  function box(ctx, x, y, w, h, r, C) {
    d().roundRect(ctx, x, y, w, h, r);
    ctx.fillStyle = C.tile;
    ctx.fill();
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  function background(ctx, C) {
    ctx.fillStyle = C.page;
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W * 0.12, 0, 0, W * 0.12, 0, W * 0.8);
    glow.addColorStop(0, 'rgba(150, 58, 24, 0.14)');
    glow.addColorStop(1, 'rgba(150, 58, 24, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
  }

  // Logo, name, ticker and King of the Pill chip on the left; price and 24h change on the right
  function header(ctx, spec, logo, C) {
    const y = P;
    const L = 60;
    ctx.save();
    ctx.beginPath();
    ctx.arc(P + L / 2, y + L / 2, L / 2, 0, Math.PI * 2);
    ctx.closePath();
    if (logo) {
      ctx.clip();
      ctx.drawImage(logo, P, y, L, L);
    } else {
      ctx.fillStyle = C.tile;
      ctx.fill();
      setFont(ctx, 700, 30, font());
      ctx.fillStyle = C.ink2;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const { name, symbol } = spec.token;
      ctx.fillText((symbol || name || '?').slice(0, 1).toUpperCase(), P + L / 2, y + L / 2 + 1);
    }
    ctx.restore();

    // Price block first: the name gets what is left
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    let priceW = 0;
    const halfW = INNER / 2 - 40;
    if (spec.price) {
      const t = fit(ctx, spec.price, halfW, { weight: 600, size: 32, min: 20, family: mono() });
      ctx.fillStyle = C.ink;
      ctx.fillText(t, W - P, y + 30);
      priceW = Math.max(priceW, ctx.measureText(t).width);
    }
    if (spec.change && spec.change.text) {
      const t = fit(ctx, spec.change.text, halfW, { weight: 600, size: 20, min: 14, family: mono() });
      ctx.fillStyle = spec.change.color || C.ink2;
      ctx.fillText(t, W - P, y + 56);
      priceW = Math.max(priceW, ctx.measureText(t).width);
    }

    const tx = P + L + 20;
    const room = W - P - (priceW ? priceW + 32 : 0) - tx;
    ctx.textAlign = 'left';
    const name = fit(ctx, spec.token.name || spec.token.symbol || 'Token', room, { weight: 700, size: 32, min: 22, family: font(), em: -0.02 });
    ctx.fillStyle = C.ink;
    ctx.fillText(name, tx, y + 30);
    spacing(ctx, 0);

    let sx = tx;
    if (spec.token.symbol) {
      const sym = fit(ctx, `$${spec.token.symbol}`, room, { weight: 500, size: 18, min: 13, family: mono(), em: 0.04 });
      ctx.fillStyle = C.muted;
      ctx.fillText(sym, tx, y + 56);
      sx = tx + ctx.measureText(sym).width + 14;
      spacing(ctx, 0);
    }
    if (spec.kotp) {
      setFont(ctx, 700, 15, font());
      const full = '💊 King of the Pill';
      const label = ctx.measureText(full).width + 24 <= tx + room - sx ? full : '💊 King';
      const cw = ctx.measureText(label).width + 24;
      if (cw <= tx + room - sx) {
        const ch = 28;
        const cy = y + 56 - 20;
        d().roundRect(ctx, sx, cy, cw, ch, ch / 2);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#fde68a';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, sx + 12, cy + ch / 2 + 1);
        ctx.textBaseline = 'alphabetic';
      }
    }

    ctx.fillStyle = C.border;
    ctx.fillRect(P, y + 80, INNER, 1.5);
    return y + 81;
  }

  function sectionTitle(ctx, text, y, C) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const t = fit(ctx, String(text).toUpperCase(), INNER, { weight: 700, size: 15, min: 11, family: font(), em: 0.08 });
    ctx.fillStyle = C.muted;
    ctx.fillText(t, P, y);
    spacing(ctx, 0);
  }

  // "152.76M (15.3%)": the figure, then its share a little smaller, both shrunk to fit together
  function drawValue(ctx, text, x, y, maxW, size, color) {
    const m = /^(.+?)\s+(\(.+\))$/.exec(text);
    if (!m) {
      const t = fit(ctx, text, maxW, { weight: 600, size, min: 14, family: mono(), em: -0.02 });
      ctx.fillStyle = color;
      ctx.fillText(t, x, y);
      spacing(ctx, 0);
      return;
    }
    const [, main, sub] = m;
    const widthAt = (s) => {
      setFont(ctx, 600, s, mono()); spacing(ctx, -0.02, s);
      const a = ctx.measureText(main).width;
      setFont(ctx, 600, s * 0.72, mono()); spacing(ctx, -0.02, s * 0.72);
      return a + s * 0.28 + ctx.measureText(sub).width;
    };
    let s = size;
    while (s > 14 && widthAt(s) > maxW) s -= 0.5;
    if (widthAt(s) > maxW) {
      // Still too long at the smallest size: one line, cut with an ellipsis
      drawValue(ctx, `${main}`, x, y, maxW, s, color);
      return;
    }
    ctx.fillStyle = color;
    setFont(ctx, 600, s, mono()); spacing(ctx, -0.02, s);
    ctx.fillText(main, x, y);
    const mw = ctx.measureText(main).width;
    setFont(ctx, 600, s * 0.72, mono()); spacing(ctx, -0.02, s * 0.72);
    ctx.fillText(sub, x + mw + s * 0.28, y);
    spacing(ctx, 0);
  }

  // Tiles in rows of up to four; a short last row splits the full width, so every row ends
  // on the same right edge
  function tiles(ctx, items, top, { h, gap, valueSize, labelBelow }, C) {
    if (!items.length) return top;
    const perRow = items.length <= 4 ? items.length : Math.ceil(items.length / Math.ceil(items.length / 4));
    let y = top;
    for (let i = 0; i < items.length; i += perRow) {
      const row = items.slice(i, i + perRow);
      const w = (INNER - gap * (row.length - 1)) / row.length;
      row.forEach((it, j) => {
        const x = P + j * (w + gap);
        box(ctx, x, y, w, h, 14, C);
        const tx = x + 24;
        const maxW = w - 48;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        const labelY = labelBelow ? y + h - 22 : y + 34;
        const valueY = labelBelow ? y + 46 : y + h - 24;
        if (labelBelow) {
          ctx.fillStyle = C.muted;
          ctx.fillText(fit(ctx, it.label, maxW, { weight: 500, size: 16, min: 11, family: font() }), tx, labelY);
        } else {
          const t = fit(ctx, String(it.label).toUpperCase(), maxW, { weight: 600, size: 14, min: 10, family: font(), em: 0.06 });
          ctx.fillStyle = C.muted;
          ctx.fillText(t, tx, labelY);
          spacing(ctx, 0);
        }
        drawValue(ctx, String(it.value || '--'), tx, valueY, maxW, valueSize, it.color || C.ink);
      });
      y += h + gap;
    }
    return y - gap;
  }

  // The Diamond hands panel: title, sample line and measure on top, one bar per mark below,
  // the rows spread evenly over the panel's height
  function diamondHands(ctx, dh, top, bottom, C) {
    box(ctx, P, top, INNER, bottom - top, 18, C);
    const ix = P + 32;
    const iw = INNER - 64;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    let chipW = 0;
    if (dh.mode) {
      setFont(ctx, 600, 16, font());
      const label = `By ${String(dh.mode).toLowerCase()}`;
      chipW = ctx.measureText(label).width + 32;
      const ch = 30;
      const cy = top + 22;
      d().roundRect(ctx, ix + iw - chipW, cy, chipW, ch, ch / 2);
      ctx.fillStyle = C.page;
      ctx.fill();
      ctx.strokeStyle = C.border;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = C.ink2;
      ctx.textBaseline = 'middle';
      ctx.fillText(label, ix + iw - chipW + 16, cy + ch / 2 + 1);
      ctx.textBaseline = 'alphabetic';
    }
    const headW = iw - (chipW ? chipW + 20 : 0);
    ctx.fillStyle = C.ink;
    ctx.fillText(fit(ctx, dh.title || 'Diamond hands', headW, { weight: 700, size: 24, min: 17, family: font(), em: -0.01 }), ix, top + 46);
    spacing(ctx, 0);
    if (dh.sample) {
      ctx.fillStyle = C.muted;
      ctx.fillText(fit(ctx, dh.sample, headW, { weight: 400, size: 16, min: 12, family: font() }), ix, top + 74);
    }

    const rows = dh.rows || [];
    if (!rows.length) return;
    const rTop = top + DH_HEAD;
    const pitch = DH_PITCH;
    const labelW = 70;
    const pctW = 78;
    const tx0 = ix + labelW + 20;
    const tw = iw - labelW - 20 - pctW - 20;
    const barH = 14;
    rows.forEach((r, i) => {
      const cy = rTop + pitch * (i + 0.5);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.fillStyle = C.ink2;
      ctx.fillText(fit(ctx, r.label, labelW, { weight: 500, size: 20, min: 12, family: mono() }), ix + labelW, cy + 1);

      d().roundRect(ctx, tx0, cy - barH / 2, tw, barH, barH / 2);
      ctx.fillStyle = C.track;
      ctx.fill();
      const pct = Number.isFinite(r.pct) ? Math.max(0, Math.min(100, r.pct)) : 0;
      if (pct > 0) {
        const fw = Math.max(barH, (tw * pct) / 100);
        const g = ctx.createLinearGradient(tx0, 0, tx0 + tw, 0);
        g.addColorStop(0, C.brandA);
        g.addColorStop(1, C.brandB);
        ctx.save();
        ctx.globalAlpha = r.alpha == null ? 1 : r.alpha;
        d().roundRect(ctx, tx0, cy - barH / 2, fw, barH, barH / 2);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.restore();
      }

      ctx.textAlign = 'right';
      ctx.fillStyle = Number.isFinite(r.pct) ? C.ink : C.muted;
      ctx.fillText(fit(ctx, r.text || '--', pctW, { weight: 600, size: 22, min: 12, family: mono() }), ix + iw, cy + 1);
    });
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  function footer(ctx, brand, C) {
    const fy = H - 38;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let x = P;
    if (brand) { ctx.drawImage(brand, x, fy - 14, 28, 28); x += 38; }
    setFont(ctx, 700, 20, font());
    ctx.fillStyle = C.ink;
    ctx.fillText('HolDEX', x, fy);
    x += ctx.measureText('HolDEX').width + 14;
    setFont(ctx, 500, 16, font());
    ctx.fillStyle = C.muted;
    const when = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    ctx.fillText(when, x, fy);
    ctx.textAlign = 'right';
    ctx.fillText(`Holder analytics for Solana tokens · ${d().SITE}`, W - P, fy);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
  }

  /**
   * Draw the image.
   * @param {object} spec
   *   token {name, symbol}; logos: image URLs to try in order; kotp: wears the crown;
   *   price, change {text, color}; title: the section title;
   *   metrics [{label, value, color}]; dh {title, sample, mode, rows [{label, pct, text, alpha}]};
   *   hb: optional Holder Behavior tiles [{label, value, color}]
   * @param {number} [scale] output pixels per layout pixel
   * @returns {Promise<HTMLCanvasElement>}
   */
  async function render(spec, scale = 2) {
    const [logo, brand] = await Promise.all([
      firstImage(spec.logos),
      d().loadImage(d().BRAND_ICON, false),
      fontsReady(),
    ]);
    // Lay out top-down first: the canvas is as tall as what this token has to show
    const metrics = spec.metrics || [];
    const perRow = metrics.length <= 4 ? metrics.length : Math.ceil(metrics.length / Math.ceil(metrics.length / 4));
    const tileRows = perRow ? Math.ceil(metrics.length / perRow) : 0;
    const dh = spec.dh || {};
    const nRows = (dh.rows || []).length;
    const hb = spec.hb && spec.hb.length ? spec.hb : null;
    const headerBottom = P + 81;
    const tilesTop = headerBottom + 58;
    const tilesBottom = tileRows ? tilesTop + tileRows * TILE_H + (tileRows - 1) * TILE_GAP : headerBottom + 20;
    const dhTop = tilesBottom + 24;
    const dhBottom = dhTop + DH_HEAD + nRows * DH_PITCH + (nRows ? DH_PAD : 0);
    const hbTop = hb ? dhBottom + 56 : 0;
    const contentBottom = hb ? hbTop + HB_H : dhBottom;
    H = Math.ceil(contentBottom + 76);

    const C = palette();
    const c = document.createElement('canvas');
    c.width = W * scale;
    c.height = H * scale;
    const ctx = c.getContext('2d');
    ctx.scale(scale, scale);
    background(ctx, C);

    header(ctx, spec, logo, C);
    sectionTitle(ctx, spec.title || 'Conviction metrics', headerBottom + 40, C);
    tiles(ctx, metrics, tilesTop, { h: TILE_H, gap: TILE_GAP, valueSize: 30 }, C);
    diamondHands(ctx, dh, dhTop, dhBottom, C);
    if (hb) {
      sectionTitle(ctx, 'Holder behavior', hbTop - 18, C);
      tiles(ctx, hb, hbTop, { h: HB_H, gap: TILE_GAP, valueSize: 28, labelBelow: true }, C);
    }
    footer(ctx, brand, C);
    return c;
  }

  // The values as the page shows them, in its colours: the metric tiles and the visible bars
  function fromGraphic(graphic) {
    const text = el => (el && el.textContent ? el.textContent.replace(/\s+/g, ' ').trim() : '');
    const color = el => {
      try { return getComputedStyle(el).color || null; } catch { return null; }
    };
    // Hidden by the page (an age-gated bar a young token has not reached): the inline
    // display:none on the element or a parent inside the section. Not layout-based, so the
    // image is the same however the section is laid out on this screen.
    const shown = (el) => {
      for (let n = el; n && n !== graphic; n = n.parentElement) {
        if (n.style && n.style.display === 'none') return false;
      }
      return !!el;
    };
    const metrics = [...graphic.querySelectorAll('.holder-metric')].filter(shown).map(t => {
      const v = t.querySelector('.holder-metric-value');
      return { label: text(t.querySelector('.holder-metric-label')), value: text(v) || '--', color: v ? color(v) : null };
    });
    const rows = [...graphic.querySelectorAll('.diamond-bar')].filter(shown).map(b => {
      const fill = b.querySelector('.diamond-bar-fill');
      const loading = !fill || fill.classList.contains('dh-loading');
      const w = fill ? parseFloat(fill.style.width) : NaN;
      return {
        label: text(b.querySelector('.diamond-bar-label')),
        pct: loading || !Number.isFinite(w) ? null : w,
        text: text(b.querySelector('.diamond-bar-pct')),
        alpha: fill && fill.classList.contains('dh-low') ? 0.55 : fill && fill.classList.contains('dh-mid') ? 0.8 : 1,
      };
    });
    // "Unavailable  Retry": the Retry button is not part of what the image says
    const sampleText = (el) => {
      if (!el) return '';
      const copy = el.cloneNode(true);
      copy.querySelectorAll('button').forEach(b => b.remove());
      return text(copy);
    };
    const modeBtn = graphic.querySelector('.dh-mode button.on');
    const modeWrap = graphic.querySelector('.dh-mode');
    return {
      metrics,
      dh: {
        title: text(graphic.querySelector('.diamond-hands-title')) || 'Diamond hands',
        sample: sampleText(graphic.querySelector('.diamond-hands-sample')),
        mode: modeBtn && modeWrap && modeWrap.style.display !== 'none' ? text(modeBtn) : null,
        rows,
      },
    };
  }

  return { render, fromGraphic, W, _test: { fromGraphic } };
})();
