'use strict';
// Scryfall-style search and sorting for the in-stock lists (sales screen and back office "Edit stock").
// The card facts (colors, mana value, type, text, legality ...) come from cards.json, which the GitHub build makes from
// Scryfall's bulk data (scripts/build-cards.mjs). This is our own matcher for the common operators, not Scryfall's engine.
// Plain words still search by name exactly as before; syntax only switches on when the text uses a filter such as set:trk,
// quotes, "-", "or" or parentheses.
const SQ = (() => {
  let data = null;                 // cards.json
  let priceFn = () => null;        // entry -> Card Kingdom NM price or null (set by the app)
  const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const norm = s => fold(s).replace(/[^a-z0-9]+/g, '');

  /* ---------- reading a card's facts ---------- */
  const idOf = e => e.key.split('|')[0];
  const finishOf = e => e.key.split('|')[1] || 'nonfoil';
  function facts(e) {
    if (e._f !== undefined && e._fd === data) return e._f;
    const p = data && data.prints[idOf(e)];
    const f = p ? { p, o: data.oracles[p[0]] } : null;
    e._f = f; e._fd = data;
    return f;
  }

  /* ---------- colors ---------- */
  const NAMES = { white: 'w', blue: 'u', black: 'b', red: 'r', green: 'g',
    azorius: 'wu', dimir: 'ub', rakdos: 'br', gruul: 'rg', selesnya: 'gw', orzhov: 'wb', izzet: 'ur', golgari: 'bg', boros: 'rw', simic: 'gu',
    bant: 'gwu', esper: 'wub', grixis: 'ubr', jund: 'brg', naya: 'rgw', abzan: 'wbg', jeskai: 'urw', sultai: 'bgu', mardu: 'rwb', temur: 'gur' };
  // -> { set: Set of 'w','u','b','r','g', special: 'colorless'|'multi'|null } or null when it isn't a color
  function parseColors(v) {
    v = fold(v).trim();
    if (v === 'c' || v === 'colorless') return { set: new Set(), special: 'colorless' };
    if (v === 'm' || v === 'multicolor' || v === 'multicolour') return { set: new Set(), special: 'multi' };
    const letters = NAMES[v] || v;
    if (!/^[wubrg]+$/.test(letters)) return null;
    return { set: new Set(letters.split('')), special: null };
  }
  const cset = str => new Set(String(str || '').toLowerCase().split('').filter(Boolean));
  const subset = (a, b) => { for (const x of a) if (!b.has(x)) return false; return true; };
  const sameSet = (a, b) => a.size === b.size && subset(a, b);
  function colorTest(have, want, op) {
    if (want.special === 'multi') return op === '!=' ? have.size < 2 : have.size >= 2;
    if (want.special === 'colorless' && (op === ':' || op === '=')) return have.size === 0;
    if (want.special === 'colorless' && op === '!=') return have.size > 0;
    const w = want.set;
    switch (op) {
      case ':': case '>=': return subset(w, have);
      case '=': return sameSet(have, w);
      case '!=': return !sameSet(have, w);
      case '<=': return subset(have, w);
      case '<': return subset(have, w) && have.size < w.size;
      case '>': return subset(w, have) && have.size > w.size;
    }
    return false;
  }

  /* ---------- small helpers ---------- */
  const RARITY = { c: 1, common: 1, u: 2, uncommon: 2, r: 3, rare: 3, m: 4, mythic: 4, s: 5, special: 5, b: 6, bonus: 6 };
  const RLET = { c: 1, u: 2, r: 3, m: 4, s: 5, b: 6 };
  // Exact names first, then these shortcuts, and only then "first format starting with the letters".
  const FORMAT_ALIAS = { s: 'standard', std: 'standard', st: 'standard', m: 'modern', mod: 'modern', p: 'pauper', pau: 'pauper', pd: 'pauper',
    c: 'commander', cmd: 'commander', edh: 'commander', cedh: 'commander', commander: 'commander', pi: 'pioneer', pio: 'pioneer', pion: 'pioneer',
    l: 'legacy', leg: 'legacy', v: 'vintage', vin: 'vintage', h: 'historic', hist: 'historic', t: 'timeless', e: 'explorer', exp: 'explorer',
    a: 'alchemy', alch: 'alchemy', b: 'brawl', sb: 'standardbrawl', o: 'oathbreaker', oath: 'oathbreaker', pc: 'paupercommander', pdh: 'paupercommander',
    pen: 'penny', d: 'duel', g: 'gladiator', gl: 'gladiator', pm: 'premodern', os: 'oldschool', old: 'oldschool', f: 'future' };
  function formatIndex(v) {
    if (!data) return -1;
    v = fold(v).replace(/[^a-z]/g, '');
    let i = data.formats.indexOf(v);
    if (i < 0 && FORMAT_ALIAS[v]) i = data.formats.indexOf(FORMAT_ALIAS[v]);
    if (i < 0 && v) i = data.formats.findIndex(f => f.startsWith(v));
    return i;
  }
  const cmp = (a, op, b) => op === ':' || op === '=' ? a === b : op === '!=' ? a !== b : op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b;
  const numOf = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
  const has = (s, v) => fold(s).includes(fold(v));

  /* ---------- the filters ---------- */
  // Each returns a function (entry) => boolean, or null if the value makes no sense (the filter is then ignored while typing).
  // data:true means it needs cards.json.
  const KEYS = {
    set: { alias: ['set', 's', 'e', 'edition'], make: (op, v) => { const s = fold(v); return e => fold(e.set) === s; } },
    cn: { alias: ['cn', 'number'], make: (op, v) => e => { const a = numOf(e.cn), b = numOf(v); return (a !== null && b !== null) ? cmp(a, op, b) : cmp(String(e.cn), op, v); } },
    qty: { alias: ['qty', 'stock', 'quantity'], make: (op, v) => { const n = numOf(v); return n === null ? null : e => cmp(e.qty, op, n); } },
    price: { alias: ['usd', 'price'], make: (op, v) => { const n = numOf(String(v).replace('$', '')); return n === null ? null : e => { const p = priceFn(e); return p != null && cmp(p, op, n); }; } },
    name: { alias: ['name', 'n'], make: (op, v) => { const n = norm(v); return e => norm(e.name).includes(n); } },
    color: { data: true, alias: ['c', 'color', 'colour', 'colors'], make: (op, v) => { const w = parseColors(v); return w && (e => { const f = facts(e); return !!f && colorTest(cset(f.o.c), w, op); }); } },
    identity: { data: true, alias: ['id', 'identity', 'ci', 'commander'], make: (op, v) => { const w = parseColors(v); if (!w) return null; const o = op === ':' ? '<=' : op; return e => { const f = facts(e); if (!f) return false; if (w.special === 'colorless') return o === '!=' ? f.o.i.length > 0 : f.o.i.length === 0; return colorTest(cset(f.o.i), w, o); }; } },
    type: { data: true, alias: ['t', 'type'], make: (op, v) => e => { const f = facts(e); return !!f && has(f.o.t, v); } },
    oracle: { data: true, alias: ['o', 'oracle', 'text'], make: (op, v) => e => { const f = facts(e); return !!f && has(f.o.o, v); } },
    mv: { data: true, alias: ['mv', 'cmc', 'manavalue'], make: (op, v) => {
      v = fold(v);
      if (v === 'even' || v === 'odd') return e => { const f = facts(e); return !!f && (f.o.m % 2 === 0) === (v === 'even'); };
      const n = numOf(v); return n === null ? null : e => { const f = facts(e); return !!f && cmp(f.o.m, op, n); }; } },
    pow: { data: true, alias: ['pow', 'power'], make: (op, v) => { const n = numOf(v); return n === null ? null : e => { const f = facts(e); const x = f && numOf(f.o.p); return x !== null && x !== undefined && cmp(x, op, n); }; } },
    tou: { data: true, alias: ['tou', 'toughness'], make: (op, v) => { const n = numOf(v); return n === null ? null : e => { const f = facts(e); const x = f && numOf(f.o.u); return x !== null && x !== undefined && cmp(x, op, n); }; } },
    loy: { data: true, alias: ['loy', 'loyalty'], make: (op, v) => { const n = numOf(v); return n === null ? null : e => { const f = facts(e); const x = f && numOf(f.o.l); return x !== null && x !== undefined && cmp(x, op, n); }; } },
    rarity: { data: true, alias: ['r', 'rarity'], make: (op, v) => { const n = RARITY[fold(v)]; return n ? e => { const f = facts(e); return !!f && cmp(RLET[f.p[3]] || 1, op, n); } : null; } },
    format: { data: true, alias: ['f', 'format', 'legal', 'legality'], make: (op, v) => { const i = formatIndex(v); return e => { const f = facts(e); return !!f && i >= 0 && (f.o.f[i] === 'l' || f.o.f[i] === 'r'); }; } },
    banned: { data: true, alias: ['banned'], make: (op, v) => { const i = formatIndex(v); return e => { const f = facts(e); return !!f && i >= 0 && f.o.f[i] === 'b'; }; } },
    restricted: { data: true, alias: ['restricted'], make: (op, v) => { const i = formatIndex(v); return e => { const f = facts(e); return !!f && i >= 0 && f.o.f[i] === 'r'; }; } },
    keyword: { data: true, alias: ['kw', 'keyword'], make: (op, v) => { const k = fold(v); return e => { const f = facts(e); return !!f && (f.o.k || []).some(x => fold(x) === k); }; } },
    year: { data: true, alias: ['year'], make: (op, v) => { const n = numOf(v); return n === null ? null : e => { const f = facts(e); return !!f && cmp(parseInt(f.p[4], 10) || 0, op, n); }; } },
    date: { data: true, alias: ['date'], make: (op, v) => /^\d{4}(-\d\d(-\d\d)?)?$/.test(v) ? (e => { const f = facts(e); return !!f && cmp(f.p[4].slice(0, v.length), op, v); }) : null },
    is: { alias: ['is'], dataFor: v => !/^(foil|nonfoil|etched)$/.test(fold(v)), make: (op, v) => {
      v = fold(v);
      const T = (e, re) => { const f = facts(e); return !!f && re.test(fold(f.o.t)); };
      switch (v) {
        case 'foil': return e => finishOf(e) === 'foil';
        case 'nonfoil': return e => finishOf(e) === 'nonfoil';
        case 'etched': return e => finishOf(e) === 'etched';
        case 'promo': return e => { const f = facts(e); return !!f && f.p[5] === 1; };
        case 'permanent': return e => T(e, /creature|artifact|enchantment|land|planeswalker|battle/);
        case 'spell': return e => T(e, /instant|sorcery/);
        case 'historic': return e => T(e, /artifact|legendary|saga/);
        case 'legendary': return e => T(e, /legendary/);
        case 'commander': return e => { const f = facts(e); return !!f && (/legendary creature/.test(fold(f.o.t)) || /can be your commander/.test(fold(f.o.o))); };
        case 'multicolor': case 'multicolored': return e => { const f = facts(e); return !!f && f.o.c.length >= 2; };
        case 'colorless': return e => { const f = facts(e); return !!f && f.o.c.length === 0; };
        case 'vanilla': return e => { const f = facts(e); return !!f && f.o.o === '' && /creature/i.test(f.o.t); };
      }
      return null; } },
  };
  const KEYMAP = {};
  for (const [k, d] of Object.entries(KEYS)) d.alias.forEach(a => { KEYMAP[a] = k; });

  /* ---------- reading the text ---------- */
  // Splits the text into ( ) and chunks, keeping "quoted phrases" whole. A chunk keeps whether it was quoted.
  function tokenize(q) {
    const out = []; let i = 0;
    while (i < q.length) {
      const ch = q[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '(' || ch === ')') { out.push({ t: ch }); i++; continue; }
      let text = '', quoted = false;
      while (i < q.length && !/[\s()]/.test(q[i])) {
        if (q[i] === '"') { quoted = true; i++; while (i < q.length && q[i] !== '"') text += q[i++]; i++; }
        else text += q[i++];
      }
      out.push({ t: 'w', text, quoted });
    }
    return out;
  }
  const FILTER_RE = /^([a-z]+)(!=|<=|>=|:|=|<|>)(.*)$/i;

  /* ---------- plain-English description of what was understood ---------- */
  const OPW = { ':': 'is', '=': 'is', '!=': 'is not', '<': 'is less than', '>': 'is more than', '<=': 'is at most', '>=': 'is at least' };
  const CNAME = { w: 'white', u: 'blue', b: 'black', r: 'red', g: 'green' };
  const RNAME = { 1: 'common', 2: 'uncommon', 3: 'rare', 4: 'mythic', 5: 'special', 6: 'bonus' };
  const listWords = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const WHY = { color: 'not a color', identity: 'not a color', qty: 'not a number', price: 'not a number', mv: 'not a number', pow: 'not a number', tou: 'not a number',
    loy: 'not a number', year: 'not a number', rarity: 'not a rarity', format: 'not a format', banned: 'not a format', restricted: 'not a format',
    date: 'dates look like 2020, 2020-05 or 2020-05-17', is: 'not an option I know' };
  function colorDesc(label, v, op) {
    const w = parseColors(v); if (!w) return '';
    if (w.special === 'multi') return op === '!=' ? 'it is not multicolored' : 'it is multicolored';
    if (w.special === 'colorless') return op === '!=' ? 'it is not colorless' : 'it is colorless';
    const words = listWords([...w.set].map(x => CNAME[x]));
    switch (op) {
      case ':': case '>=': return `${label} includes ${words}`;
      case '=': return `${label} is exactly ${words}`;
      case '!=': return `${label} is not exactly ${words}`;
      case '<=': return `${label} is within ${words} (no other colors)`;
      case '<': return `${label} is within ${words}, but not all of it`;
      case '>': return `${label} includes ${words} plus at least one more color`;
    }
    return '';
  }
  function describe(key, op, v) {
    const num = (label, x) => `${label} ${OPW[op]} ${x}`;
    switch (key) {
      case 'set': return `its set is ${String(v).toUpperCase()}`;
      case 'cn': return num('its collector number', v);
      case 'qty': return `we have ${{ ':': 'exactly', '=': 'exactly', '!=': 'not exactly', '<': 'fewer than', '>': 'more than', '<=': 'at most', '>=': 'at least' }[op]} ${v} in stock`;
      case 'price': return num('its Card Kingdom NM price', '$' + String(v).replace('$', ''));
      case 'name': return `its name contains "${v}"`;
      case 'color': return colorDesc('its color', v, op);
      case 'identity': return colorDesc('its color identity', v, op === ':' ? '<=' : op);
      case 'type': return `its type line includes "${v}"`;
      case 'oracle': return `its rules text includes "${v}"`;
      case 'mv': return /^(even|odd)$/i.test(v) ? `its mana value is ${v.toLowerCase()}` : num('its mana value', v);
      case 'pow': return num('its power', v);
      case 'tou': return num('its toughness', v);
      case 'loy': return num('its loyalty', v);
      case 'rarity': return num('its rarity', RNAME[RARITY[fold(v)]]);
      case 'format': { const i = formatIndex(v); return `the card is legal in ${i >= 0 ? cap(data.formats[i]) : v}`; }
      case 'banned': { const i = formatIndex(v); return `the card is banned in ${i >= 0 ? cap(data.formats[i]) : v}`; }
      case 'restricted': { const i = formatIndex(v); return `the card is restricted in ${i >= 0 ? cap(data.formats[i]) : v}`; }
      case 'keyword': return `it has the keyword ${v}`;
      case 'year': return num('its release year', v);
      case 'date': return num('its release date', v);
      case 'is': return ({ foil: 'it is foil', nonfoil: 'it is nonfoil', etched: 'it is etched foil', promo: 'it is a promo printing', permanent: 'it is a permanent',
        spell: 'it is an instant or sorcery', historic: 'it is historic', legendary: 'it is legendary', commander: 'it can be your commander',
        multicolor: 'it is multicolored', multicolored: 'it is multicolored', colorless: 'it is colorless', vanilla: 'it is a vanilla creature' })[fold(v)] || '';
    }
    return '';
  }
  const joinAnd = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + (a.length > 2 ? ',' : '') + ' and ' + a[a.length - 1];

  function compile(q) {
    q = String(q || '').trim();
    const res = { syntax: false, needsData: false, ignored: [], test: null, empty: !q };
    if (!q) return res;
    const toks = tokenize(q);
    let pos = 0;
    const ignored = res.ignored;

    // does the text use any syntax at all? (otherwise the old plain name search is used)
    let syntax = toks.some(t => t.t !== 'w') || toks.some(t => t.quoted || /^-./.test(t.text) || /^!/.test(t.text));
    for (const t of toks) if (t.t === 'w' && !t.quoted) { const m = FILTER_RE.exec(t.text.replace(/^-/, '')); if (m && KEYMAP[m[1].toLowerCase()]) syntax = true; }
    if (!syntax) {
      // plain words. A filter we don't know (otag:removal, art:...) is only noted, so the app can explain an empty result.
      for (const t of toks) if (t.t === 'w') { const m = FILTER_RE.exec(t.text); if (m && m[3] && !/^\d/.test(m[1])) ignored.push(m[1] + m[2] + m[3] + ' (not a filter I know)'); }
      return res;
    }
    res.syntax = true;

    const peek = () => toks[pos];
    function atom() {
      const t = toks[pos++];
      if (t.t === '(') { const n = orExpr(); if (peek() && peek().t === ')') pos++; return n; }
      if (t.t === ')') return () => true;
      let text = t.text, neg = false;
      if (text.startsWith('-') && text.length > 1) { neg = true; text = text.slice(1); }
      let f, d = '';
      const exact = text.startsWith('!') && text.length > 1;
      if (exact) { const want = fold(text.slice(1)).trim(); f = e => fold(e.name) === want; d = `its name is exactly "${text.slice(1)}"`; }
      else {
        const m = t.quoted && !/^[a-z]+(!=|<=|>=|:|=|<|>)/i.test(t.text.replace(/^-/, '')) ? null : FILTER_RE.exec(text);
        const key = m && KEYMAP[m[1].toLowerCase()];
        if (m && key) {
          const def = KEYS[key]; let value = m[3], op = m[2];
          const dbl = /^(<=|>=|!=|<|>|=)(.+)$/.exec(value);        // "mv=<4" / "mv:>=2" mean the same as "mv<4" / "mv>=2"
          if (dbl && (op === '=' || op === ':') && ['mv', 'pow', 'tou', 'loy', 'year', 'date', 'price', 'qty', 'cn', 'rarity'].includes(key)) { op = dbl[1]; value = dbl[2]; }
          if (value === '') f = () => true;                       // still typing: "set:" filters nothing yet
          else {
            let made = def.make(op, value);
            if (made !== null && made !== undefined && data && (key === 'format' || key === 'banned' || key === 'restricted') && formatIndex(value) < 0) made = null;
            if (made === null || made === undefined) { ignored.push(m[1] + m[2] + m[3] + ' (' + (WHY[key] || 'makes no sense') + ')'); f = () => true; }
            else { f = made; d = describe(key, op, value); if (def.data || (def.dataFor && def.dataFor(value))) res.needsData = true; }
          }
        } else if (m && !t.quoted && m[3] !== '') {
          ignored.push(m[1] + m[2] + m[3] + ' (not a filter I know)');   // otag:, art: ...: nothing is filtered, a note explains it
          f = () => true;
        } else {
          const n = norm(text); f = n ? (e => norm(e.name).includes(n)) : (() => true);
          if (n) d = `its name contains "${text}"`;
        }
      }
      const g = neg ? (e => !f(e)) : f;
      g.d = neg && d ? `it is not true that ${d}` : d;
      return g;
    }
    function andExpr() {
      const parts = [];
      while (pos < toks.length) {
        const t = peek();
        if (t.t === ')') break;
        if (t.t === 'w' && !t.quoted && /^or$/i.test(t.text)) break;
        if (t.t === 'w' && !t.quoted && /^and$/i.test(t.text)) { pos++; continue; }
        parts.push(atom());
      }
      const g = e => parts.every(p => p(e));
      g.d = joinAnd(parts.map(p => p.d).filter(Boolean));
      return g;
    }
    function orExpr() {
      const alts = [andExpr()];
      while (peek() && peek().t === 'w' && !peek().quoted && /^or$/i.test(peek().text)) { pos++; alts.push(andExpr()); }
      if (alts.length === 1) return alts[0];
      const g = e => alts.some(a => a(e));
      const ds = alts.map(a => a.d).filter(Boolean);
      g.d = ds.length > 1 ? 'either (' + ds.join(') or (') + ')' : ds[0] || '';
      return g;
    }
    let tree = orExpr();
    while (pos < toks.length) { pos++; const more = orExpr(); const prev = tree; const g = e => prev(e) && more(e); g.d = joinAnd([prev.d, more.d].filter(Boolean)); tree = g; }   // stray ")" etc.
    res.test = tree;
    res.desc = tree.d || '';
    return res;
  }

  /* ---------- sorting ---------- */
  const COLOR_RANK = { w: 1, u: 2, b: 3, r: 4, g: 5 };
  function colorKey(f) {
    const c = f ? f.o.c.toLowerCase() : null;
    if (c === null) return 99;
    if (c.length === 0) return 0;
    if (c.length === 1) return COLOR_RANK[c];
    return 10 + c.length * 10 + c.split('').reduce((n, x) => n * 6 + COLOR_RANK[x], 0) / 1e5;   // gold cards after mono, by number of colors
  }
  const cnNum = cn => { const n = parseInt(cn, 10); return Number.isFinite(n) ? n : 1e9; };
  const SORTS = {
    name: { label: 'Name', dirs: ['A to Z', 'Z to A'] },
    set: { label: 'Set (release date, then number)', dirs: ['Oldest first', 'Newest first'] },
    color: { label: 'Color', dirs: ['W U B R G, then gold', 'Reverse'] },
    mv: { label: 'Mana value', dirs: ['Low to high', 'High to low'], data: true },
    price: { label: 'Price (Card Kingdom)', dirs: ['Low to high', 'High to low'] },
    qty: { label: 'Copies in stock', dirs: ['Low to high', 'High to low'] },
  };
  // Returns a comparator for entries. dir: 1 = first label, -1 = second.
  function sorter(by, dir) {
    const nameCmp = (a, b) => a.name.localeCompare(b.name) || String(a.setName).localeCompare(String(b.setName)) || a.key.localeCompare(b.key);
    const tie = (a, b) => nameCmp(a, b);
    // numbers: entries without a value always go last, whichever way it's sorted
    const numeric = get => (a, b) => { const x = get(a), y = get(b); if (x == null && y == null) return tie(a, b); if (x == null) return 1; if (y == null) return -1; return (x - y) * dir || tie(a, b); };
    switch (by) {
      case 'set': return (a, b) => {
        const fa = facts(a), fb = facts(b);
        const da = fa ? fa.p[4] : '', db = fb ? fb.p[4] : '';
        if (!da !== !db) return da ? -1 : 1;                       // cards with no data yet always go last
        return (da < db ? -1 : da > db ? 1 : 0) * dir || String(a.set).localeCompare(String(b.set)) * dir || (cnNum(a.cn) - cnNum(b.cn)) * dir || String(a.cn).localeCompare(String(b.cn)) * dir || tie(a, b);
      };
      case 'color': return numeric(e => { const k = colorKey(facts(e)); return k === 99 ? null : k; });
      case 'mv': return numeric(e => { const f = facts(e); return f ? f.o.m : null; });
      case 'price': return numeric(e => priceFn(e));
      case 'qty': return numeric(e => e.qty);
      default: return (a, b) => nameCmp(a, b) * dir;
    }
  }

  const TIPS = [
    ['Just type', 'part of a name: <code>vic riva</code>. Quotes keep words together: <code>"sol ring"</code>. <code>!"Sol Ring"</code> is an exact name.'],
    ['set:trk', 'set code (<code>s:</code> and <code>e:</code> work too). <code>cn:12</code> collector number.'],
    ['c:wu &nbsp; c=wu &nbsp; c&lt;=wu', 'colors: has these, exactly these, only these. <code>c:m</code> multicolor, <code>c:c</code> colorless, <code>c:azorius</code>. <code>id:</code> is color identity.'],
    ['mv&lt;=4 &nbsp; mv=3', 'mana value (<code>cmc</code> works too). Also <code>pow</code>, <code>tou</code>, <code>loy</code>, <code>year</code>, <code>date&gt;=2020-01-01</code>.'],
    ['f:modern &nbsp; f:m', 'legal in a format (a short start of the name is enough: <code>f:std</code>, <code>f:edh</code>). <code>banned:</code> and <code>restricted:</code> too.'],
    ['t:creature &nbsp; o:"draw a card"', 'type line and rules text. <code>kw:flying</code> keyword. <code>r:rare</code>, <code>r&gt;=rare</code> rarity.'],
    ['is:foil &nbsp; is:nonfoil', 'finish. Also <code>is:etched</code>, <code>is:promo</code>, <code>is:commander</code>, <code>is:permanent</code>, <code>is:spell</code>.'],
    ['usd&lt;5 &nbsp; qty&gt;=4', 'Card Kingdom price, and how many copies we have in stock.'],
    ['-t:land &nbsp; (c:r or c:g)', '<code>-</code> leaves out, <code>or</code> either, parentheses group. Everything else means "and".'],
  ];
  const tipsHTML = () => '<table>' + TIPS.map(([a, b]) => `<tr><td><b>${a}</b></td><td>${b}</td></tr>`).join('') + '</table><p class="muted">Search runs on Scryfall card data rebuilt every 6 hours, so a brand-new set may take a few hours to be searchable by color, mana value, etc.</p>';

  return {
    compile, sorter, SORTS, tipsHTML,
    setData(d) { data = d; },
    setPrice(fn) { priceFn = fn; },
    get ready() { return !!data; },
  };
})();
if (typeof window !== 'undefined') window.SQ = SQ;
