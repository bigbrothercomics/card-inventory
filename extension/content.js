// All Seeing Inventory buttons on Scryfall, two bubbles on every card (search grids and card pages):
//   top-left:  [+ Add] → [−] n [+1] (n = copies added from this page) for this exact printing, "n in stock", and
//              [▾] every printing and finish of the card, each with its own stock and − / +
//   top-right: [Missing]  adds the card (as its original printing) to Missing Cards
(function () {
  if (window.__asiLoaded) return;
  window.__asiLoaded = true;

  const FIN_LABEL = { nonfoil: '', foil: 'Foil', etched: 'Etched' };
  const cards = new Map();     // scryfall id -> card object from the Scryfall API
  const qty = new Map();       // "id|finish" -> stock count (undefined = not looked up yet)
  const pending = new Map();   // "id|finish" -> saves in flight
  let missing = null;          // Set of oracle ids on Missing Cards

  /* ---------- plumbing ---------- */
  const alive = () => { try { return !!chrome.runtime && !!chrome.runtime.id; } catch (e) { return false; } };
  function api(action, data) {
    return new Promise((resolve, reject) => {
      if (!alive()) return reject(new Error('The extension was updated. Refresh this page'));
      chrome.runtime.sendMessage({ type: 'api', action, data }, r => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (!r || !r.ok) return reject(new Error((r && r.error) || 'Request failed'));
        resolve(r);
      });
    });
  }
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let lastSf = 0;
  async function sf(url, opts) {
    const w = lastSf + 110 - Date.now(); if (w > 0) await sleep(w); lastSf = Date.now();
    const r = await fetch(url, opts);
    if (!r.ok && r.status !== 404) throw new Error('Scryfall returned ' + r.status);
    return r.status === 404 ? null : r.json();
  }

  let toastTimer;
  function toast(msg, bad) {
    let t = document.getElementById('asi-toast');
    if (!t) { t = document.createElement('div'); t.id = 'asi-toast'; document.body.appendChild(t); }
    t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, 3500);
  }

  // Every change made from Scryfall is logged under the name "Scryfall".
  async function needWho() { return 'Scryfall'; }

  const defaultFinish = c => { const f = c.finishes || ['nonfoil']; return f.includes('nonfoil') ? 'nonfoil' : f.includes('foil') ? 'foil' : 'etched'; };
  const keyOf = (id, finish) => id + '|' + finish;
  const oracleOf = c => c.oracle_id || (c.card_faces && c.card_faces[0] && c.card_faces[0].oracle_id) || '';

  /* ---------- finding cards on the page ---------- */
  const CARD_PATH = /^\/card\/[^/]+\/[^/]+/;
  function findHosts() {
    const out = [];
    document.querySelectorAll('.card-grid-item[data-card-id]:not([data-asi])').forEach(el => out.push({ host: el, id: el.dataset.cardId }));
    // A card page: scryfall.com/card/…, and also a search with only one result, which shows the card page
    // while the address stays /search. Detect it by what's on the page rather than the address.
    if (CARD_PATH.test(location.pathname) || document.querySelector('.card-image .card-image-front, .card-image img')) {
      const img = document.querySelector('.card-image:not([data-asi])');
      const cur = document.querySelector('.print-langs-item.current[data-card-id], .deckbuilder-card-add-button[data-card-id]');
      if (img && cur) out.push({ host: img, id: cur.dataset.cardId, page: true });
    }
    return out.filter(h => /^[0-9a-f-]{36}$/.test(h.id || ''));
  }

  async function loadCards(ids) {
    const need = ids.filter(id => !cards.has(id));
    for (let i = 0; i < need.length; i += 75) {
      const j = await sf('https://api.scryfall.com/cards/collection', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifiers: need.slice(i, i + 75).map(id => ({ id })) }) });
      (j && j.data || []).forEach(c => cards.set(c.id, c));
    }
  }

  async function lookup(keys) {
    const need = [...new Set(keys)].filter(k => !qty.has(k));
    if (!need.length) return;
    const r = await api('lookup', { keys: need });
    Object.entries(r.qty || {}).forEach(([k, v]) => qty.set(k, v));
  }

  async function loadMissing() {
    const r = await api('missing');
    missing = new Set((r.cards || []).map(c => c.oracle));
  }

  /* ---------- the two bubbles on each card ---------- */
  // Left bubble: [+ Add] → after the first click [−] 3 [+1], plus stock and the ▾ versions list.
  // Right bubble: [Missing].
  const added = new Map();     // "id|finish" -> copies added from Scryfall on this page (net)
  // A card that comes in both regular and foil (most commons and uncommons) gets a second row, "+ Foil", under "+ Add",
  // so a foil can be added without opening the ▾ list.
  const hasFoilRow = c => defaultFinish(c) === 'nonfoil' && (c.finishes || []).includes('foil');
  function addHTML(c) {
    const f = defaultFinish(c), k = keyOf(c.id, f), n = qty.get(k), a = added.get(k) || 0;
    const tag = FIN_LABEL[f] ? `<span class="asi-fin">${FIN_LABEL[f]}</span>` : '';
    const main = n === undefined ? '<span class="asi-n">…</span>'
      : a > 0 ? `<button data-a="dec" data-f="${f}" title="Undo one: remove one ${esc(f)} copy from inventory">−</button><span class="asi-added" title="Copies you added from this page">${a}</span><button data-a="inc" data-f="${f}" class="asi-add" title="Add one more ${esc(f)} copy">+1</button>`
      : `<button data-a="inc" data-f="${f}" class="asi-add" title="Add one ${esc(f)} copy of this printing to inventory">+ Add</button>`;
    let foilRow = '', foilN = 0;
    if (hasFoilRow(c)) {
      const fk = keyOf(c.id, 'foil'), fa = added.get(fk) || 0; foilN = qty.get(fk) || 0;
      const fmain = qty.get(fk) === undefined ? '<span class="asi-n">…</span>'
        : fa > 0 ? `<span class="asi-fin">Foil</span><button data-a="dec" data-f="foil" title="Undo one: remove one foil copy from inventory">−</button><span class="asi-added" title="Foil copies you added from this page">${fa}</span><button data-a="inc" data-f="foil" class="asi-add asi-addfoil" title="Add one more foil copy">+1</button>`
        : `<button data-a="inc" data-f="foil" class="asi-add asi-addfoil" title="Add one foil copy of this printing to inventory">+ Foil</button>`;
      foilRow = `<span class="asi-stock${pending.get(fk) ? ' busy' : ''}">${fmain}</span>`;
    }
    const stock = n === undefined ? '' : `<span class="asi-instock${n || foilN ? ' asi-has' : ''}" title="In stock now, all conditions">${n} in stock${foilRow && foilN ? ` · ${foilN} foil` : ''}</span>`;
    return `<span class="asi-stock${pending.get(k) ? ' busy' : ''}">${tag}${main}<button data-a="ver" class="asi-ver" title="Every version of this card">▾</button></span>${foilRow}${stock}`;
  }
  function missHTML(c) {
    const onList = missing && missing.has(oracleOf(c));
    return `<button data-a="miss" class="asi-miss${onList ? ' on' : ''}" title="${onList ? 'On Missing Cards. Click to take it off' : 'Add this card to Missing Cards'}">${onList ? '✓ Missing' : 'Missing'}</button>`;
  }

  function drawBars(id) {
    const c = cards.get(id); if (!c) return;
    document.querySelectorAll(`.asi-bar[data-id="${id}"]`).forEach(bar => { bar.innerHTML = bar.classList.contains('asi-right') ? missHTML(c) : addHTML(c); });
  }

  /* ---------- session counter (bottom-left) and quick mode ---------- */
  // Counts copies added from Scryfall since the last Reset, across all Scryfall tabs, so a box's total can be checked against the app.
  // "Click a card to add it" makes a plain click on a card picture add one copy (Shift+click = foil) instead of opening the card.
  // Quick mode (click a card to add; number keys; minus/Backspace) is OFF by default. Turning it on lasts 24 hours on this computer,
  // then it switches itself off again.
  const QUICK_MS = 24 * 60 * 60 * 1000;
  let hud = { n: 0, foil: 0, quickUntil: 0 };
  const quickOn = () => Date.now() < (hud.quickUntil || 0);
  const hudSave = () => { try { if (alive()) chrome.storage.local.set({ asiHud: hud }); } catch (e) {} };
  function hudDraw() {
    let el = document.getElementById('asi-hud');
    if (!el) {
      el = document.createElement('div'); el.id = 'asi-hud';
      el.innerHTML = '<span class="asi-hn"></span><label title="Quick mode: click a card picture to add one copy (Shift+click = foil). Hover a card and press 1-9 to add that many (Shift+number = foil); minus or Backspace takes one off. Stays on for 24 hours on this computer."><input type="checkbox" id="asi-quick"> Quick mode</label><button data-h="reset" title="Set the count back to 0 (start of a new box)">Reset</button><span class="asi-hkeys"></span><span class="asi-hver" title="Version of this extension. If it is not the newest one you were given, reload it at chrome://extensions"></span>';
      try { el.querySelector('.asi-hver').textContent = 'v' + chrome.runtime.getManifest().version; } catch (e) {}
      document.body.appendChild(el);
    }
    el.querySelector('.asi-hn').innerHTML = `<b>${hud.n}</b> added` + (hud.foil ? ` <span>(${hud.foil} foil)</span>` : '');
    const on = quickOn();
    el.querySelector('#asi-quick').checked = on;
    el.querySelector('.asi-hkeys').textContent = on ? 'click = +1 · right-click = −1 · Shift = foil · keys 1–9' : '';
    document.body.classList.toggle('asi-quick', on);
  }
  function hudLoad() {
    try { if (alive()) chrome.storage.local.get({ asiHud: hud }, r => { hud = Object.assign(hud, r.asiHud || {}); if (document.querySelector('.asi-bar')) hudDraw(); }); } catch (e) {}
  }
  try { chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.asiHud) { hud = Object.assign(hud, ch.asiHud.newValue || {}); if (document.getElementById('asi-hud')) hudDraw(); } }); } catch (e) {}
  const hudCount = (delta, finish) => { hud.n = Math.max(0, hud.n + delta); if (finish !== 'nonfoil') hud.foil = Math.max(0, hud.foil + delta); hudSave(); hudDraw(); };
  const drawAll = () => document.querySelectorAll('.asi-bar[data-id]').forEach(b => drawBars(b.dataset.id));

  async function decorate() {
    const hosts = findHosts();
    if (!hosts.length) return;
    hosts.forEach(h => {
      h.host.dataset.asi = '1';
      h.host.classList.add('asi-host');
      if (h.page) h.host.classList.add('asi-page');
      ['asi-left', 'asi-right'].forEach(side => {
        const bar = document.createElement('div');
        bar.className = 'asi-bar ' + side; bar.dataset.id = h.id;
        bar.innerHTML = '<span class="asi-n">…</span>';
        h.host.appendChild(bar);
      });
    });
    hudDraw();
    try {
      const ids = hosts.map(h => h.id);
      if (!missing) loadMissing().then(drawAll).catch(() => {});
      await loadCards(ids);
      await lookup(ids.map(id => cards.get(id)).filter(Boolean).flatMap(c => [keyOf(c.id, defaultFinish(c))].concat(hasFoilRow(c) ? [keyOf(c.id, 'foil')] : [])));
      ids.forEach(drawBars);
    } catch (e) {
      hosts.forEach(h => h.host.querySelectorAll('.asi-left').forEach(b => { b.innerHTML = '<span class="asi-err" title="' + esc(e.message) + '">Inventory offline</span>'; }));
    }
  }

  /* ---------- actions ---------- */
  async function change(c, finish, delta) {
    const k = keyOf(c.id, finish);
    const known = qty.has(k), before = qty.get(k) || 0;
    // Only refuse a removal when we KNOW there are none. If the stock number hasn't arrived yet, send it anyway: the inventory
    // never goes below 0, and its reply sets the right number.
    if (known && before + delta < 0) { toast(`None of ${c.name}${FIN_LABEL[finish] ? ' (' + FIN_LABEL[finish] + ')' : ''} in stock to remove`, true); return; }
    // The screen updates at once. The clicks are then sent to the inventory one request at a time per card and finish, with
    // clicks made while a request is in flight merged into one net change (add, remove, add = a single +1). Sending them all
    // at the same moment let them arrive out of order and the inventory (which never goes below 0) ended up different from
    // the screen. After every reply the screen is set to what the inventory says.
    if (known) qty.set(k, before + delta);
    added.set(k, Math.max(0, (added.get(k) || 0) + delta));
    want.set(k, (want.get(k) || 0) + delta);
    drawBars(c.id); drawPanel();
    if (!pending.get(k)) flush(c, finish, k);
  }
  const want = new Map();   // "id|finish" -> net change not yet sent
  async function flush(c, finish, k) {
    pending.set(k, 1);
    try {
      while (want.get(k)) {
        const d = want.get(k); want.set(k, 0);
        try {
          const r = await api('adjust', { id: c.id, finish, delta: d, who: await needWho(), meta: { name: c.name, set: c.set, setName: c.set_name, cn: c.collector_number } });
          qty.set(k, Math.max(0, r.qty + (want.get(k) || 0)));                       // the inventory's number, plus clicks still waiting
          added.set(k, Math.min(added.get(k) || 0, qty.get(k)));                      // can't have added more than there is
          hudCount(d, finish);
          if (!want.get(k)) toast(`${d > 0 ? 'Added' : 'Removed'} ${Math.abs(d) > 1 ? Math.abs(d) + '× ' : ''}${c.name} (${c.set.toUpperCase()} #${c.collector_number}${FIN_LABEL[finish] ? ', ' + FIN_LABEL[finish] : ''}). In stock: ${r.qty}`);
        } catch (e) {
          // not saved: put the screen back to what the inventory last said (everything still waiting is dropped with it)
          want.set(k, 0); qty.delete(k); added.set(k, 0);
          toast('Not saved: ' + e.message + '. Check the count', true);
          try { await lookup([k]); } catch (x) {}
        }
        drawBars(c.id); drawPanel();
      }
    } finally { pending.delete(k); drawBars(c.id); drawPanel(); }
  }

  // Missing Cards keeps one entry per card, shown as its original printing.
  async function addMissing(c, btn) {
    const oracle = oracleOf(c);
    const redraw = () => document.querySelectorAll('.asi-bar[data-id]').forEach(b => { const x = cards.get(b.dataset.id); if (x && oracleOf(x) === oracle) drawBars(x.id); });
    if (missing && missing.has(oracle)) {
      // Clicking "✓ Missing" again takes the card off Missing Cards.
      btn.disabled = true; btn.textContent = '…';
      try {
        await api('missingRemove', { oracle, who: await needWho() });
        missing.delete(oracle);
        toast(`Removed ${c.name} from Missing Cards`);
      } catch (e) { toast('Not removed: ' + e.message, true); }
      return redraw();
    }
    const name = await needWho();
    btn.disabled = true; btn.textContent = '…';
    try {
      let orig = null;
      for (const q of [`oracleid:${oracle} game:paper -is:promo`, `oracleid:${oracle}`]) {
        const j = await sf('https://api.scryfall.com/cards/search?order=released&dir=asc&unique=prints&q=' + encodeURIComponent(q));
        if (j && j.data && j.data.length) { orig = j.data[0]; break; }
      }
      orig = orig || c;
      const r = await api('missingAdd', { who: name, oracle, id: orig.id, name: orig.name, set: orig.set, setName: orig.set_name, cn: orig.collector_number });
      (missing || (missing = new Set())).add(oracle);
      toast(r.already ? `${c.name} was already on Missing Cards` : `Added ${c.name} to Missing Cards (${orig.set_name})`);
    } catch (e) { toast('Not added: ' + e.message, true); }
    redraw();
  }

  /* ---------- versions panel ---------- */
  // Printings of a card are fetched once per card and kept; hovering a card starts the fetch early so the ▾ list is ready on click.
  const printsCache = new Map();   // oracle id -> Promise of the paper printings
  function getPrints(c) {
    const o = oracleOf(c);
    if (!printsCache.has(o)) {
      printsCache.set(o, (async () => {
        const prints = [];
        let url = c.prints_search_uri || ('https://api.scryfall.com/cards/search?unique=prints&order=released&q=' + encodeURIComponent('oracleid:' + o));
        while (url) { const j = await sf(url); if (!j) break; prints.push(...j.data.filter(p => (p.games || []).includes('paper'))); url = j.has_more ? j.next_page : null; }
        prints.forEach(p => cards.set(p.id, p));
        return prints;
      })().catch(e => { printsCache.delete(o); throw e; }));
    }
    return printsCache.get(o);
  }
  const lookupPrints = prints => lookup(prints.flatMap(p => (p.finishes || ['nonfoil']).map(f => keyOf(p.id, f))));
  let prefetchT;
  function prefetch(id) {
    clearTimeout(prefetchT);
    prefetchT = setTimeout(() => { const c = cards.get(id); if (c) getPrints(c).then(lookupPrints).catch(() => {}); }, 250);
  }

  let panel = null; // {card, anchor, prints, el}
  async function openPanel(c, anchor) {
    closePanel();
    const el = document.createElement('div');
    el.id = 'asi-panel';
    el.innerHTML = `<div class="asi-ph"><b>${esc(c.name)}</b><button data-a="close" title="Close">×</button></div><div class="asi-pb">Loading versions…</div>`;
    document.body.appendChild(el);
    panel = { card: c, anchor, prints: null, el };
    place();
    try {
      const prints = await getPrints(c);
      if (!panel || panel.card !== c) return;
      panel.prints = prints;
      drawPanel();                       // rows show at once; stock numbers show "…" until the inventory answers
      await lookupPrints(prints);
      drawPanel();
    } catch (e) { if (panel && panel.card === c) panel.el.querySelector('.asi-pb').textContent = 'Could not load versions: ' + e.message; }
  }
  function drawPanel() {
    if (!panel || !panel.prints) return;
    const rows = panel.prints.flatMap(p => (p.finishes || ['nonfoil']).map(f => ({ p, f, k: keyOf(p.id, f) })));
    const total = rows.reduce((n, r) => n + (qty.get(r.k) || 0), 0);
    panel.el.querySelector('.asi-pb').innerHTML = `<div class="asi-sum">${panel.prints.length} printings · ${total} in stock</div>` + rows.map(({ p, f, k }) => {
      const known = qty.get(k) !== undefined, n = qty.get(k) || 0;
      return `<div class="asi-row${n ? ' has' : ''}${p.id === panel.card.id ? ' cur' : ''}" data-id="${p.id}" data-f="${f}">
        <span class="asi-rn"><b>${esc(p.set_name)}</b> <span>${esc(p.set.toUpperCase())} #${esc(p.collector_number)}${FIN_LABEL[f] ? ' · ' + FIN_LABEL[f] : ''}</span></span>
        <span class="asi-stock${pending.get(k) ? ' busy' : ''}"><button data-a="pdec" ${n ? '' : 'disabled'}>−</button><span class="asi-n${n ? ' asi-has' : ''}">${known ? n : '…'}</span><button data-a="pinc" ${known ? '' : 'disabled'}>+</button></span></div>`;
    }).join('');
  }
  function place() {
    if (!panel) return;
    const r = panel.anchor.getBoundingClientRect(), w = 340, H = window.innerHeight;
    panel.el.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
    // Open below the button, or above it when there's more room there; never past the window edge.
    const below = H - r.bottom - 12, above = r.top - 12;
    if (below >= 260 || below >= above) { panel.el.style.top = (r.bottom + 4) + 'px'; panel.el.style.bottom = ''; panel.el.style.maxHeight = Math.max(160, below) + 'px'; }
    else { panel.el.style.top = ''; panel.el.style.bottom = (H - r.top + 4) + 'px'; panel.el.style.maxHeight = Math.max(160, above) + 'px'; }
  }
  function closePanel() { if (panel) { panel.el.remove(); panel = null; } }

  /* ---------- events ---------- */
  document.addEventListener('click', e => {
    const h = e.target.closest('#asi-hud [data-h]');
    if (h) { hud.n = 0; hud.foil = 0; hudSave(); hudDraw(); return; }
    if (e.target.closest('#asi-hud')) {
      if (e.target.id === 'asi-quick') { hud.quickUntil = e.target.checked ? Date.now() + QUICK_MS : 0; hudSave(); hudDraw(); }
      return;
    }
    const b = e.target.closest('#asi-panel [data-a], .asi-bar [data-a]');
    if (!b) {
      // Quick mode: a plain click on a card picture adds one copy (Shift+click: foil) instead of opening the card page.
      const g = quickOn() && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest('#asi-panel, .asi-bar') && e.target.closest('.card-grid-item.asi-host');
      if (g) {
        const c = cards.get(g.dataset.cardId);
        if (c) {
          e.preventDefault(); e.stopPropagation();
          const f = e.shiftKey && hasFoilRow(c) ? 'foil' : defaultFinish(c);
          change(c, f, 1).catch(x => toast(x.message, true));
          return;
        }
      }
      if (panel && !e.target.closest('#asi-panel')) closePanel(); return;
    }
    e.preventDefault(); e.stopPropagation();
    const a = b.dataset.a;
    if (a === 'close') return closePanel();
    if (a === 'pinc' || a === 'pdec') {
      const row = b.closest('.asi-row'); const c = cards.get(row.dataset.id);
      if (c) change(c, row.dataset.f, a === 'pinc' ? 1 : -1).catch(x => toast(x.message, true));
      return;
    }
    const bar = b.closest('.asi-bar'); const c = bar && cards.get(bar.dataset.id); if (!c) return;
    if (a === 'inc' || a === 'dec') change(c, b.dataset.f || defaultFinish(c), a === 'inc' ? 1 : -1).catch(x => toast(x.message, true));
    else if (a === 'miss') addMissing(c, b).catch(x => toast(x.message, true));
    else if (a === 'ver') { if (panel && panel.card === c) closePanel(); else openPanel(c, b); }
  }, true);
  // Quick mode: right-click a card picture to take one copy off (Shift+right-click = foil). The browser's right-click menu is skipped there.
  document.addEventListener('contextmenu', e => {
    if (!quickOn() || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('#asi-panel, .asi-bar, #asi-hud')) return;
    const g = e.target.closest('.card-grid-item.asi-host'); const c = g && cards.get(g.dataset.cardId); if (!c) return;
    e.preventDefault(); e.stopPropagation();
    change(c, e.shiftKey && hasFoilRow(c) ? 'foil' : defaultFinish(c), -1).catch(x => toast(x.message, true));
  }, true);
  // Keyboard: hover a card and press 1-9 to add that many copies in one go (Shift+number = foil). Minus or Backspace takes one off.
  let hoverId = null;
  document.addEventListener('mouseover', e => { const b = e.target.closest && e.target.closest('.asi-host'); const bar = b && b.querySelector('.asi-bar[data-id]'); const id = bar ? bar.dataset.id : null; if (id && id !== hoverId) prefetch(id); hoverId = id; });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') return closePanel();
    if (e.ctrlKey || e.metaKey || e.altKey || !hoverId || !quickOn()) return;
    const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const c = cards.get(hoverId); if (!c) return;
    const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code || '');
    const minus = e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === 'Backspace';
    if (!m && !minus) return;
    let f = defaultFinish(c);
    if (e.shiftKey) { if (!hasFoilRow(c)) return toast('This card has no separate foil version here', true); f = 'foil'; }
    e.preventDefault();
    change(c, f, m ? +m[1] : -1).catch(x => toast(x.message, true));
  });
  window.addEventListener('scroll', place, { passive: true });
  window.addEventListener('resize', place);

  // Coming back to the tab: refresh stock and Missing Cards (someone may have changed them).
  window.addEventListener('focus', async () => {
    if (!document.querySelector('.asi-bar')) return;
    try {
      // Refresh in place: the old numbers stay on screen (and usable) until the new ones arrive, so a click right after
      // switching back to the tab never meets an "unknown" stock.
      const keys = [...qty.keys()];
      const [r] = await Promise.all([keys.length ? api('lookup', { keys }) : { qty: {} }, loadMissing()]);
      Object.entries(r.qty || {}).forEach(([k, v]) => { if (!pending.get(k) && !want.get(k)) qty.set(k, v); });
      drawAll(); drawPanel();
    } catch (e) {}
  });

  let t;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(decorate, 150); }).observe(document.body, { childList: true, subtree: true });
  setInterval(() => { if (document.getElementById('asi-hud')) hudDraw(); }, 60000);   // shows the box unticked once the 24 hours are up
  hudLoad();
  decorate();
})();
