/**
 * Where a scanned QR lands.
 *
 * This page has one job and about four seconds to do it: take the single-use code out of the URL
 * fragment, spend it, and get the person into HolDEX. It runs before
 * anything else on the phone, so it deliberately loads no wallet adapter and no API client -
 * just config and the pairing client.
 */
(function linkPage() {
  const el = (id) => document.getElementById(id);
  const dom = {
    icon: el('dl-icon'),
    spinner: el('dl-spinner'),
    heading: el('dl-heading'),
    message: el('dl-message'),
    walletChip: el('dl-wallet'),
    results: el('dl-results'),
    actions: el('dl-actions')
  };

  const ICONS = {
    ok: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    error: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    tick: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    cross: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>'
  };

  function setIcon(stateName) {
    dom.icon.dataset.state = stateName;
    if (stateName === 'ok') dom.icon.innerHTML = ICONS.ok;
    else if (stateName === 'error') dom.icon.innerHTML = ICONS.error;
  }

  function addResult(name, note, ok) {
    const row = document.createElement('div');
    row.className = 'dl-result';

    const mark = document.createElement('span');
    mark.style.color = ok ? 'var(--green)' : 'var(--red)';
    mark.style.flexShrink = '0';
    mark.innerHTML = ok ? ICONS.tick : ICONS.cross;

    const body = document.createElement('div');
    body.className = 'dl-result-body';
    const title = document.createElement('div');
    title.className = 'dl-result-name';
    title.textContent = name;
    const sub = document.createElement('div');
    sub.className = 'dl-result-note';
    sub.textContent = note;
    body.appendChild(title);
    body.appendChild(sub);

    row.appendChild(mark);
    row.appendChild(body);
    dom.results.appendChild(row);
    dom.results.hidden = false;
  }

  function addAction(label, href, primary) {
    const a = document.createElement('a');
    a.className = `btn ${primary ? 'btn-primary' : 'btn-secondary'}`;
    a.href = href;
    a.textContent = label;
    dom.actions.appendChild(a);
    dom.actions.hidden = false;
  }

  function fail(heading, message) {
    dom.spinner.remove();
    setIcon('error');
    dom.heading.textContent = heading;
    dom.message.textContent = message;
    addAction('Open HolDEX', '/', true);
  }

  async function run() {
    const { siteToken } = deviceLink.parseLinkHash(window.location.hash);

    /**
     * Strip the codes from the address bar before doing anything with them. From here on the URL
     * is safe to screenshot, share or leave in history: the credentials only exist in this
     * closure. Done first so it happens even if a request below throws.
     */
    if (window.location.hash) {
      history.replaceState(null, '', window.location.pathname);
    }

    if (!siteToken) {
      fail('This link is not valid', 'Generate a fresh code on your desktop and scan it again. Codes expire after two minutes and only work once.');
      return;
    }

    await redeem(siteToken);
  }

  async function redeem(siteToken) {
    let wallet = null;
    let siteOk = false;
    let codeRefused = false;

    try {
      wallet = await deviceLink.redeemSiteCode(siteToken);
      siteOk = true;
      addResult('HolDEX', 'Connected. Your holdings and paid tools are here.', true);
    } catch (err) {
      // Only a 400 means the code itself is spent or expired. A network error, rate limit or
      // server error leaves it unspent, so the page must not say it was used.
      codeRefused = err.status === 400;
      addResult('HolDEX', err.message || 'Could not connect', false);
    }

    dom.spinner.remove();

    if (!siteOk && codeRefused) {
      setIcon('error');
      dom.heading.textContent = 'That code has been used';
      dom.message.textContent = 'Each code works once and lasts two minutes. Generate a new one on your desktop.';
      addAction('Open HolDEX', '/', true);
      return;
    }

    if (!siteOk) {
      setIcon('error');
      dom.heading.textContent = 'Could not reach HolDEX';
      dom.message.textContent = 'Your code was not used and still works until it expires (two minutes). Check your connection and try again.';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn btn-primary';
      retry.textContent = 'Try again';
      retry.onclick = () => {
        dom.results.textContent = '';
        dom.results.hidden = true;
        dom.actions.textContent = '';
        dom.actions.hidden = true;
        dom.spinner = document.createElement('div');
        dom.spinner.className = 'dl-spinner';
        dom.icon.dataset.state = 'working';
        dom.icon.textContent = '';
        dom.icon.appendChild(dom.spinner);
        dom.heading.textContent = 'Connecting your phone';
        dom.message.textContent = '';
        redeem(siteToken).catch(() => {
          fail('Something went wrong', 'We could not reach HolDEX. Check your connection and scan a fresh code.');
        });
      };
      dom.actions.appendChild(retry);
      dom.actions.hidden = false;
      addAction('Open HolDEX', '/', false);
      return;
    }

    setIcon('ok');
    dom.heading.textContent = 'Your phone is connected';
    dom.message.textContent = 'Stays connected until you disconnect it from the desktop.';

    if (wallet) {
      dom.walletChip.textContent = `${wallet.slice(0, 4)}…${wallet.slice(-4)}`;
      dom.walletChip.hidden = false;
    }

    addAction('Open HolDEX', '/', true);
  }

  run().catch(() => {
    fail('Something went wrong', 'We could not reach HolDEX. Check your connection and scan a fresh code.');
  });
})();
