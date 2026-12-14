// The share sheet (2026-12-13): the one dialog every Share button on the site opens. It shows the
// image that will be shared and offers the same actions everywhere: Share… (the phone's share
// menu), Copy image, Download and Copy link.
//
// Before this, each button did its own thing: the King of the Pill and board buttons opened a
// dialog, the token page's Share copied a link without a word on phones, the holder analytics
// and Cultify buttons went straight to the share menu or the clipboard with no preview, and the
// chart images had separate copy and download icons. On phones the direct ones often failed:
// navigator.share() and clipboard.write() need a recent tap (Safari is strict about it), and
// they were called only after the screenshot library had loaded and drawn the page.
//
// So the image is drawn first, while the sheet shows "Drawing the image…", and kept as a ready
// PNG Blob (and File). Every action then runs straight inside its own click, with nothing to
// await before the browser call. The preview is an <img> of that PNG, so on a phone a long press
// on it also saves it to Photos.
//
// Loaded on every page with a Share button, before the scripts that use it. Depends on nothing
// but `toast` and `utils` when they are there.
const shareSheet = (() => {
  const SITE = 'https://holdex.live';

  const ICONS = {
    share: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>',
    copy: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    download: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    link: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  };

  function note(kind, text) {
    if (typeof toast !== 'undefined' && toast[kind]) toast[kind](text);
  }

  // holdex.live/share/<mint> unfurls with the token's preview card and sends people on to its
  // page (tokenDetail.useShareableUrl). Local dev has no /share rewrite, so it links the API.
  function tokenLink(mint) {
    const isLocal = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
    const base = isLocal && typeof API_BASE_URL !== 'undefined' ? API_BASE_URL : SITE;
    return `${base}/share/${encodeURIComponent(mint || '')}`;
  }

  // holdex-<symbol>-<kind>-<yyyymmdd>.png (no symbol part when there is none)
  function filename(kind, token) {
    const { symbol = '', name = '' } = token || {};
    const base = String(symbol || name || '').replace(/^\$/, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    return `holdex-${base ? `${base}-` : ''}${kind}-${stamp}.png`;
  }

  function canShareFiles() {
    try {
      return !!(navigator.share && navigator.canShare && typeof File !== 'undefined' &&
        navigator.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] }));
    } catch { return false; }
  }

  function canCopyImage() {
    return typeof ClipboardItem !== 'undefined' && !!(navigator.clipboard && navigator.clipboard.write);
  }

  function toPng(x) {
    if (x instanceof Blob) {
      if (x.type === 'image/png') return Promise.resolve(x);
      // A JPEG (the link preview card) is redrawn as PNG: image clipboards take PNG only
      return createImageBitmap(x).then((bmp) => {
        const c = document.createElement('canvas');
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext('2d').drawImage(bmp, 0, 0);
        return toPng(c);
      });
    }
    return new Promise((resolve, reject) =>
      x.toBlob(b => (b ? resolve(b) : reject(new Error('Could not export the image'))), 'image/png'));
  }

  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // Copy text; utils.copyToClipboard (api.js) when the page has it, which also covers http pages
  function copyText(text) {
    if (typeof utils !== 'undefined' && utils.copyToClipboard) return utils.copyToClipboard(text, false);
    return navigator.clipboard.writeText(text).then(() => true, () => false);
  }

  let current = null;

  /**
   * Open the share sheet.
   * @param {object} o
   * @param {string} o.title dialog heading ("Share the King of the Pill")
   * @param {string} o.what names the image in messages ("King of the Pill image")
   * @param {(variant: string|undefined) => Promise<HTMLCanvasElement|Blob>} [o.render] draws
   *   the image; leave out for a link-only sheet
   * @param {string|(variant) => string} [o.kind] filename part ("holders", "king-of-the-pill")
   * @param {{name?: string, symbol?: string}} [o.token] filename part
   * @param {string} [o.link] the address Copy link copies and the share menu sends
   * @param {string} [o.text] the message the share menu sends with the image
   * @param {{key: string, label: string}[]} [o.variants] a toggle between versions of the image
   * @param {string} [o.variant] the version shown first
   * @param {(key: string) => void} [o.onVariant] called when the toggle moves
   * @param {'image'|'link'} [o.prefer] which copy action leads on a computer (default image)
   * @param {string} [o.ratio] the preview box's aspect ratio while drawing ("1200 / 675")
   * @param {HTMLElement} [o.opener] gets focus back on close
   */
  function open(o) {
    if (current) current.close();
    const hasImage = typeof o.render === 'function';
    const files = hasImage && canShareFiles();
    const nativeLink = !files && !!o.link && typeof navigator.share === 'function';
    const copyImg = hasImage && canCopyImage();
    // Phones lead with their own share menu; computers with copying (image, or the link)
    const lead = (files || nativeLink) && window.matchMedia?.('(pointer: coarse)').matches
      ? 'native'
      : (o.prefer === 'link' && o.link) ? 'link' : copyImg ? 'copy' : hasImage ? 'download' : 'link';
    let variant = o.variant || (o.variants && o.variants[0] && o.variants[0].key);

    const btn = (act, icon, label) =>
      `<button type="button" class="share-sheet-action${act === lead ? ' primary' : ''}" data-act="${act}">${icon}<span>${label}</span></button>`;
    const acts = [];
    if (files || nativeLink) acts.push(['native', btn('native', ICONS.share, 'Share…')]);
    if (copyImg) acts.push(['copy', btn('copy', ICONS.copy, 'Copy image')]);
    if (hasImage) acts.push(['download', btn('download', ICONS.download, 'Download')]);
    if (o.link) acts.push(['link', btn('link', ICONS.link, 'Copy link')]);
    acts.sort((a, b) => (b[0] === lead) - (a[0] === lead));

    const overlay = document.createElement('div');
    overlay.className = 'share-sheet-overlay';
    overlay.innerHTML = `
      <div class="share-sheet" role="dialog" aria-modal="true" aria-labelledby="share-sheet-title">
        <div class="share-sheet-head">
          <h2 id="share-sheet-title"></h2>
          <button type="button" class="share-sheet-close" aria-label="Close">&times;</button>
        </div>
        ${o.variants && o.variants.length > 1 ? `<div class="share-sheet-toggle" role="group" aria-label="What the image shows">
          ${o.variants.map(v => `<button type="button" data-variant="${v.key}"></button>`).join('')}
        </div>` : ''}
        ${hasImage ? '<div class="share-sheet-preview" aria-live="polite"><span class="share-sheet-loading">Drawing the image…</span></div>' : ''}
        ${!hasImage && o.link ? '<div class="share-sheet-url"></div>' : ''}
        <div class="share-sheet-actions">${acts.map(a => a[1]).join('')}</div>
      </div>`;
    // Titles, labels and links can carry token names: set as text, never as HTML
    overlay.querySelector('#share-sheet-title').textContent = o.title || 'Share';
    (o.variants || []).forEach(v => {
      const b = overlay.querySelector(`[data-variant="${CSS.escape(v.key)}"]`);
      if (b) b.textContent = v.label;
    });
    const urlBox = overlay.querySelector('.share-sheet-url');
    if (urlBox) urlBox.textContent = o.link;
    const preview = overlay.querySelector('.share-sheet-preview');
    if (preview && o.ratio) preview.style.aspectRatio = o.ratio;
    document.body.appendChild(overlay);
    document.body.classList.add('share-sheet-open');

    const what = o.what || 'Image';
    const kind = () => (typeof o.kind === 'function' ? o.kind(variant) : o.kind) || 'image';
    let ready = null; // { blob, file, url } for the image on screen
    let seq = 0;
    const imageActs = overlay.querySelectorAll('[data-act="copy"], [data-act="download"]' + (files ? ', [data-act="native"]' : ''));

    function setBusy(busy) {
      imageActs.forEach(b => { b.disabled = busy; });
    }

    function draw() {
      if (!hasImage) return;
      const mine = ++seq;
      overlay.querySelectorAll('[data-variant]').forEach(b => {
        b.setAttribute('aria-pressed', b.dataset.variant === variant ? 'true' : 'false');
      });
      setBusy(true);
      if (ready) { URL.revokeObjectURL(ready.url); ready = null; }
      const box = preview.getBoundingClientRect();
      if (box.height) preview.style.minHeight = `${Math.round(box.height)}px`; // no jump on toggle
      preview.innerHTML = '<span class="share-sheet-loading">Drawing the image…</span>';
      Promise.resolve()
        .then(() => o.render(variant))
        .then(toPng)
        .then((blob) => {
          if (mine !== seq || !overlay.isConnected) return;
          const name = filename(kind(), o.token);
          ready = { blob, url: URL.createObjectURL(blob), file: typeof File !== 'undefined' ? new File([blob], name, { type: 'image/png' }) : null, name };
          const img = new Image();
          img.className = 'share-sheet-img';
          img.alt = `${o.title || what} (preview)`;
          img.src = ready.url;
          preview.innerHTML = '';
          preview.style.aspectRatio = '';
          preview.style.minHeight = '';
          preview.appendChild(img);
          setBusy(false);
        })
        .catch((err) => {
          if (mine !== seq || !overlay.isConnected) return;
          console.warn('[shareSheet] could not draw the image:', err);
          preview.innerHTML = '<span class="share-sheet-loading">Could not draw the image. Close and try again.</span>';
        });
    }

    function close() {
      if (current !== api) return;
      current = null;
      seq++;
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      document.body.classList.remove('share-sheet-open');
      if (ready) URL.revokeObjectURL(ready.url);
      if (o.opener && o.opener.isConnected) o.opener.focus();
    }

    // Keys stop here while the sheet is open: a dialog under it (the chart modal) would otherwise
    // close on the same Escape, pull Tab focus back into itself, or delete a drawing on Backspace
    function onKey(e) {
      e.stopPropagation();
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab') return;
      // Keep focus inside the dialog
      const f = [...overlay.querySelectorAll('button:not([disabled])')];
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!overlay.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    }

    // Each action calls the browser API synchronously inside the click: no await before it
    function act(name) {
      if (name === 'link') {
        copyText(o.link).then(ok => note(ok ? 'success' : 'error', ok ? 'Link copied' : 'Could not copy the link'));
        return;
      }
      if (name === 'native' && !files) {
        navigator.share({ title: o.title, text: o.text, url: o.link }).catch((err) => {
          if (err && err.name === 'AbortError') return;
          console.warn('[shareSheet] share failed:', err && err.message);
          copyText(o.link).then(ok => note(ok ? 'success' : 'error', ok ? 'Sharing is not available here, so the link was copied' : 'Could not share the link'));
        });
        return;
      }
      if (!ready) return;
      const r = ready;
      if (name === 'download') {
        saveBlob(r.blob, r.name);
        note('success', `${what} downloaded`);
      } else if (name === 'copy') {
        navigator.clipboard.write([new ClipboardItem({ 'image/png': r.blob })]).then(
          () => note('success', `${what} copied`),
          (err) => {
            console.warn('[shareSheet] clipboard write failed:', err && err.message);
            saveBlob(r.blob, r.name);
            note('success', 'Copying images is blocked here, so it was downloaded');
          });
      } else if (name === 'native') {
        // The link goes in the message: with a url beside the files, some share targets keep
        // the link and drop the image.
        const text = [o.text, o.link].filter(Boolean).join(' ');
        navigator.share({ files: [r.file], ...(text ? { text } : {}) }).catch((err) => {
          if (err && err.name === 'AbortError') return;
          console.warn('[shareSheet] share failed:', err && err.message);
          note('error', 'Could not open the share menu. Use Copy image or Download instead.');
        });
      }
    }

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) return close();
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.classList.contains('share-sheet-close')) return close();
      if (b.dataset.variant) {
        if (b.dataset.variant === variant) return;
        variant = b.dataset.variant;
        if (o.onVariant) o.onVariant(variant);
        draw();
        return;
      }
      if (b.dataset.act) act(b.dataset.act);
    });
    document.addEventListener('keydown', onKey, true);

    const api = { close };
    current = api;
    draw();
    const focus = overlay.querySelector(`[data-variant="${variant}"]`) || overlay.querySelector('.share-sheet-action.primary') || overlay.querySelector('.share-sheet-close');
    if (focus) focus.focus();
    return api;
  }

  // The screenshot library for the sections drawn from the page itself (holder analytics,
  // Cultify), loaded once on first use
  let h2c = null;
  function html2canvasLib() {
    if (typeof html2canvas !== 'undefined') return Promise.resolve(html2canvas);
    if (!h2c) {
      h2c = Promise.race([
        new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js';
          script.integrity = 'sha384-ZZ1pncU3bQe8y31yfZdMFdSpttDoPmOZg2wguVK9almUodir1PghgT0eY7Mrty8H';
          script.crossOrigin = 'anonymous';
          script.onload = () => resolve(html2canvas);
          script.onerror = () => reject(new Error('Failed to load screenshot library'));
          document.head.appendChild(script);
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Screenshot library load timeout')), 10000)),
      ]).catch((err) => { h2c = null; throw err; });
    }
    return h2c;
  }

  // html2canvas draws text cut off with no ellipsis ("31.32M (3.7%" under LOCKED, 2026-12),
  // so in its cloned document every ellipsis text that overflows its box gets a smaller
  // font until it fits. Pass as html2canvas's onclone; the page itself is not touched.
  function fitOverflowingText(doc, root) {
    const view = doc.defaultView;
    const scope = root || doc.body;
    if (!view || !scope) return;
    const MIN_PX = 7;
    for (const el of scope.querySelectorAll('*')) {
      // text-overflow: ellipsis marks the one-line texts the page clips on purpose
      if (view.getComputedStyle(el).textOverflow !== 'ellipsis' || !el.clientWidth) continue;
      if (el.scrollWidth <= el.clientWidth) continue;
      // Keep the line's height, so the tile keeps its size and its neighbours stay aligned
      el.style.lineHeight = `${el.clientHeight}px`;
      // A few passes: the width is not exactly proportional to the size (letter spacing, rounding)
      for (let i = 0; i < 6 && el.scrollWidth > el.clientWidth; i++) {
        const size = parseFloat(view.getComputedStyle(el).fontSize);
        if (!(size > MIN_PX)) break;
        const next = Math.max(MIN_PX, Math.floor(size * (el.clientWidth / el.scrollWidth) * 4) / 4);
        el.style.fontSize = `${next < size ? next : size - 0.5}px`;
      }
    }
  }

  // A logo as a data: URL, so html2canvas draws it without tainting the canvas
  async function logoDataUrl(src) {
    if (!src) return '';
    if (src.startsWith('data:')) return src;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve) => {
      const t = setTimeout(resolve, 2500);
      img.onload = img.onerror = () => { clearTimeout(t); resolve(); };
      img.src = src;
    });
    if (!img.naturalWidth) return '';
    try {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      return c.toDataURL('image/png');
    } catch { return ''; }
  }

  return { open, tokenLink, filename, html2canvasLib, logoDataUrl, fitOverflowingText, ICONS, _test: { filename } };
})();
