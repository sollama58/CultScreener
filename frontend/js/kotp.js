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
    if (typeof kotpShot !== 'undefined' && typeof shareSheet !== 'undefined') {
      var shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.className = 'kotp-share-btn';
      shareBtn.title = 'Share the King of the Pill';
      shareBtn.setAttribute('aria-label', 'Share the King of the Pill');
      shareBtn.setAttribute('aria-haspopup', 'dialog');
      shareBtn.innerHTML = shareSheet.ICONS.share + '<span>Share</span>';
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

  var MODE_KEY = 'holdex.kotpShareMode';

  function savedMode() {
    try { return localStorage.getItem(MODE_KEY) === 'podium' ? 'podium' : 'king'; } catch (e) { return 'king'; }
  }

  // The share sheet (js/shareSheet.js): the image, King only or King + runners-up, with the
  // token's /share link
  function openShare(token, opener) {
    var withRunners = kotpShot.hasRunners(token);
    var sym = token.symbol ? '$' + token.symbol : (token.name || 'the King');
    shareSheet.open({
      title: 'Share the King of the Pill',
      what: 'King of the Pill image',
      render: function (mode) { return kotpShot.render(token, mode); },
      kind: function (mode) { return mode === 'podium' ? 'king-of-the-pill-top3' : 'king-of-the-pill'; },
      token: { name: token.name, symbol: token.symbol },
      variants: withRunners ? [{ key: 'king', label: 'King only' }, { key: 'podium', label: 'King + runners-up' }] : null,
      variant: withRunners ? savedMode() : 'king',
      onVariant: function (mode) { try { localStorage.setItem(MODE_KEY, mode); } catch (err) { /* private mode */ } },
      link: shareSheet.tokenLink(token.mintAddress || ''),
      text: sym + ' is King of the Pill on HolDEX',
      ratio: '1200 / 675',
      opener: opener,
    });
  }

  // One request shared with the table chips (tokenTable.js) when api.js is loaded
  var pending = (typeof api !== 'undefined' && api.kingOfPill)
    ? api.kingOfPill()
    : fetch(apiBase + '/api/tokens/king-of-pill')
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { return d ? d.token : null; });
  pending.then(function (token) { if (token) render(token); }).catch(function () {});
})();
