// ── King of the Pill widget ─────────────────────────────────
// An external file, not an inline <script>: the site's CSP (script-src 'self') has no
// 'unsafe-inline', so an inline block is silently dropped. This file populates #kotp-wrap.
(function () {
  var wrap = document.getElementById('kotp-wrap');
  if (!wrap) return;

  var apiBase = (typeof API_BASE_URL !== 'undefined') ? API_BASE_URL : '';

  function esc(s) {
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function fmtChange(v) {
    if (v == null) return { text: '', cls: 'na' };
    var sign = v >= 0 ? '+' : '';
    return { text: sign + v.toFixed(2) + '% 24h', cls: v >= 0 ? 'pos' : 'neg' };
  }

  // The automatic King is the top daily Diamond Hands score (services/kingOfPill.js);
  // a hand-picked override keeps the original wording.
  function tooltipText(token) {
    var k = token.kotp;
    if (!k || k.mode !== 'auto') {
      return 'King of the Pill is chosen by the most-raided community token, including their HolDEX link. Winner determined by ASDF CultRaid Tech.';
    }
    var parts = ['King of the Pill goes to the curated token with the strongest Diamond Hands score: how long its holders have held, judged against what its age makes possible, with a bonus for holders sticking around, for trading activity (24h volume, and volume against market cap) and for price momentum over 24h, 7d and 30d.'];
    var reign = [];
    if (k.score != null) reign.push('Score ' + Number(k.score).toFixed(1));
    if (k.reignDay) reign.push('day ' + k.reignDay + ' of its reign');
    if (reign.length) parts.push(esc(reign.join(', ')) + '.');
    if (k.contenders && k.contenders.length) {
      parts.push('Next in line: ' + k.contenders.map(function (c) {
        var label = c.symbol ? '$' + c.symbol : (c.name || '?');
        return esc(label) + (c.score != null ? ' (' + Number(c.score).toFixed(1) + ')' : '');
      }).join(', ') + '.');
    }
    parts.push('Scores update once a day and the crown moves every few days.');
    return parts.join(' ');
  }

  function proxied(raw) {
    raw = raw || '';
    return (typeof utils !== 'undefined' && utils.proxyImageUrl) ? utils.proxyImageUrl(raw) : raw;
  }

  // One retry through the image proxy, then hide the logo. Attached rather than written as an
  // onerror="" attribute: the page's CSP has no 'unsafe-inline' in script-src, so an inline
  // handler is refused outright.
  function onLogoError() {
    if (typeof utils !== 'undefined' && utils.retryProxiedImage &&
        utils.retryProxiedImage(this, utils.getDefaultLogo())) return;
    this.style.visibility = 'hidden';
  }

  // The home hero card (2026-12-11 Arcade board): a gold strip with the reign day, the King with
  // its Diamond Hands score in big pixel type, and the next three in line along the bottom.
  // Logos go through the image proxy like every other logo on the site: hotlinked straight from
  // the source they 403 on ipfs.io and other hotlink-blocking gateways.
  function render(token) {
    if (!token) { wrap.innerHTML = ''; return; }
    var k = token.kotp || {};
    var auto = k.mode === 'auto' && k.score != null;
    var logo = proxied(token.logoUri);
    var chg  = fmtChange(token.priceChange24h);
    var mint = token.mintAddress || '';
    var name = esc(token.name || token.symbol || '');
    var sym  = esc(token.symbol || '');
    var big  = auto ? Number(k.score).toFixed(1) : (chg.text ? chg.text.replace(' 24h', '') : '');
    var bigCls = auto ? 'score' : chg.cls;
    var sub  = name + (auto ? ' · Diamond Hands score' : (chg.text ? ' · 24h' : ''));
    var contenders = (k.contenders || []).slice(0, 3);

    var card = document.createElement('div');
    card.className = 'kotp-card';
    card.innerHTML =
      '<div class="kotp-strip">' +
        '<span class="kotp-strip-title">King of the Pill</span>' +
        (k.reignDay ? '<span class="kotp-reign">Day ' + esc(k.reignDay) + ' of reign</span>' : '') +
        '<button type="button" class="kotp-help" aria-expanded="false" aria-controls="kotp-help-box" aria-label="How the King is picked">?</button>' +
      '</div>' +
      '<div class="kotp-help-box" id="kotp-help-box" hidden>' + tooltipText(token) + '</div>' +
      '<a class="kotp-main" href="token.html?mint=' + encodeURIComponent(mint) + '">' +
        (logo ? '<img class="kotp-logo" src="' + esc(logo) + '" alt="" width="72" height="72">' : '') +
        '<span class="kotp-info">' +
          (big ? '<span class="kotp-big ' + bigCls + '">' + esc(big) + '</span>' : '') +
          (sym ? '<span class="kotp-symbol">$' + sym + '</span>' : '') +
          '<span class="kotp-name">' + sub + '</span>' +
        '</span>' +
      '</a>' +
      '<div class="kotp-foot">' +
        contenders.map(function (c, i) {
          var cl = proxied(c.logoUri);
          var label = esc(c.symbol || c.name || '?');
          return '<a class="kotp-next" href="token.html?mint=' + encodeURIComponent(c.mintAddress || '') + '" title="' + esc((c.name || c.symbol || '') + (c.score != null ? ', score ' + Number(c.score).toFixed(1) : '')) + '">' +
            '<span class="kotp-next-rank">#' + (i + 2) + '</span>' +
            (cl ? '<img src="' + esc(cl) + '" alt="" width="20" height="20">' : '') +
            '<span class="kotp-next-sym">' + label + '</span>' +
          '</a>';
        }).join('') +
      '</div>';

    // Share image of the King (js/kotpShot.js)
    if (typeof kotpShot !== 'undefined' && typeof chartShot !== 'undefined') {
      var shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.className = 'kotp-share-btn';
      shareBtn.title = 'Share the King of the Pill';
      shareBtn.setAttribute('aria-label', 'Share the King of the Pill');
      shareBtn.setAttribute('aria-haspopup', 'dialog');
      shareBtn.innerHTML = SHARE_ICON + '<span>Share</span>';
      shareBtn.addEventListener('click', function () { openShare(token, shareBtn); });
      card.querySelector('.kotp-foot').appendChild(shareBtn);
    }

    wrap.innerHTML = '';
    wrap.appendChild(card);
    card.querySelectorAll('img').forEach(function (img) { img.addEventListener('error', onLogoError); });

    var help = card.querySelector('.kotp-help');
    var box = card.querySelector('.kotp-help-box');
    function setHelp(open) {
      box.hidden = !open;
      help.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    help.addEventListener('click', function (e) {
      e.stopPropagation();
      setHelp(box.hidden);
    });
    document.addEventListener('click', function (e) {
      if (!box.hidden && !card.contains(e.target)) setHelp(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !box.hidden) { setHelp(false); help.focus(); }
    });
  }

  var SHARE_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>';
  var MODE_KEY = 'holdex.kotpShareMode';

  function savedMode() {
    try { return localStorage.getItem(MODE_KEY) === 'podium' ? 'podium' : 'king'; } catch (e) { return 'king'; }
  }

  // holdex.live/share/<mint> unfurls with the token's preview card and sends people on to its
  // page (see tokenDetail.js). Local dev has no /share rewrite, so it links the API directly.
  function shareLink(mint) {
    var isLocal = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
    return (isLocal ? apiBase : 'https://holdex.live') + '/share/' + encodeURIComponent(mint);
  }

  // The share dialog: a preview of the image, King only or King + runners-up, and copy,
  // download, native share (phones) and copy link.
  function openShare(token, opener) {
    var withRunners = kotpShot.hasRunners(token);
    var mode = withRunners ? savedMode() : 'king';
    var sym = token.symbol ? '$' + token.symbol : (token.name || 'the King');
    var who = { name: token.name, symbol: token.symbol };
    var canFiles = false;
    try {
      canFiles = !!(navigator.canShare && typeof File !== 'undefined' &&
        navigator.canShare({ files: [new File([''], 'k.png', { type: 'image/png' })] }));
    } catch (e) { canFiles = false; }

    var overlay = document.createElement('div');
    overlay.className = 'kotp-share-overlay';
    overlay.innerHTML =
      '<div class="kotp-share-panel" role="dialog" aria-modal="true" aria-labelledby="kotp-share-title">' +
        '<div class="kotp-share-head">' +
          '<h2 id="kotp-share-title">Share the King of the Pill</h2>' +
          '<button type="button" class="kotp-share-close" aria-label="Close">&times;</button>' +
        '</div>' +
        (withRunners
          ? '<div class="kotp-share-toggle" role="group" aria-label="What the image shows">' +
              '<button type="button" data-mode="king">King only</button>' +
              '<button type="button" data-mode="podium">King + runners-up</button>' +
            '</div>'
          : '') +
        '<div class="kotp-share-preview" aria-live="polite"><span class="kotp-share-loading">Drawing the image…</span></div>' +
        '<div class="kotp-share-actions">' +
          '<button type="button" class="kotp-share-action primary" data-act="copy">' + chartShot.ICONS.copy + '<span>Copy image</span></button>' +
          '<button type="button" class="kotp-share-action" data-act="download">' + chartShot.ICONS.download + '<span>Download</span></button>' +
          (canFiles ? '<button type="button" class="kotp-share-action" data-act="native">' + SHARE_ICON + '<span>Share…</span></button>' : '') +
          '<button type="button" class="kotp-share-action" data-act="link">' + LINK_ICON + '<span>Copy link</span></button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    document.body.classList.add('kotp-share-open');

    var preview = overlay.querySelector('.kotp-share-preview');
    var canvas = null;
    var drawing = null;
    var seq = 0;

    function draw() {
      var mine = ++seq;
      overlay.querySelectorAll('[data-mode]').forEach(function (b) {
        b.setAttribute('aria-pressed', b.dataset.mode === mode ? 'true' : 'false');
      });
      drawing = kotpShot.render(token, mode).then(function (c) {
        if (mine !== seq) return c;
        canvas = c;
        c.className = 'kotp-share-canvas';
        c.setAttribute('role', 'img');
        c.setAttribute('aria-label', mode === 'podium'
          ? 'King of the Pill image: ' + sym + ' with the two runners-up'
          : 'King of the Pill image: ' + sym);
        preview.innerHTML = '';
        preview.appendChild(c);
        return c;
      });
      return drawing;
    }

    // The blob for the image on screen (the drawing in flight when the toggle just moved)
    function make() {
      return drawing.then(function (c) { return kotpShot.toBlob(c || canvas); });
    }

    function kind() { return mode === 'podium' ? 'king-of-the-pill-top3' : 'king-of-the-pill'; }

    function close() {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      document.body.classList.remove('kotp-share-open');
      if (opener) opener.focus();
    }

    function onKey(e) {
      if (e.key === 'Escape') close();
    }

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) return close();
      var t = e.target.closest('button');
      if (!t) return;
      if (t.classList.contains('kotp-share-close')) return close();
      if (t.dataset.mode && t.dataset.mode !== mode) {
        mode = t.dataset.mode;
        try { localStorage.setItem(MODE_KEY, mode); } catch (err) { /* private mode */ }
        draw();
        return;
      }
      var act = t.dataset.act;
      if (act === 'copy') chartShot.copy(make, kind(), { what: 'King of the Pill image', token: who });
      else if (act === 'download') chartShot.download(make, kind(), { what: 'King of the Pill image', token: who });
      else if (act === 'link') utils.copyToClipboard(shareLink(token.mintAddress || ''), false).then(function (ok) {
        if (ok && typeof toast !== 'undefined') toast.success('Share link copied');
      });
      else if (act === 'native') {
        make().then(function (blob) {
          var file = new File([blob], chartShot.filename(kind(), who), { type: 'image/png' });
          return navigator.share({ files: [file], title: 'King of the Pill: ' + sym, text: sym + ' is King of the Pill on HolDEX', url: shareLink(token.mintAddress || '') });
        }).catch(function (err) {
          if (err && err.name === 'AbortError') return;
          console.warn('[kotp] share failed:', err && err.message);
          if (typeof toast !== 'undefined') toast.error('Could not share the image');
        });
      }
    });
    document.addEventListener('keydown', onKey);

    draw().catch(function (err) {
      console.warn('[kotp] share image failed:', err);
      preview.innerHTML = '<span class="kotp-share-loading">Could not draw the image</span>';
    });
    var first = overlay.querySelector('[data-mode="' + mode + '"]') || overlay.querySelector('[data-act="copy"]');
    if (first) first.focus();
  }

  var LINK_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';

  // One request shared with the table chips (tokenTable.js) when api.js is loaded
  var pending = (typeof api !== 'undefined' && api.kingOfPill)
    ? api.kingOfPill()
    : fetch(apiBase + '/api/tokens/king-of-pill')
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { return d ? d.token : null; });
  pending.then(function (token) { if (token) render(token); }).catch(function () {});
})();
