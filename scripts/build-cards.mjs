// Downloads Scryfall's "Default Cards" bulk file (one entry per printing) and writes a slim cards.json for the app's
// Scryfall-style search and sorting (set:, c:, mv<=4, f:modern, t:, o:, r:, pow/tou, kw: ...).
// Usage: node scripts/build-cards.mjs [outFile] [localBulkFile]
//
// Output: { built, formats: [...], oracles: [ {n,m,c,i,t,o,p,u,l,k,f} ], prints: { scryfallId: [oracleIndex, set, collectorNumber, rarity, releasedAt, flags] } }
//   oracles: one record per card (all printings share it): n name, m mana value, c colors (e.g. "WU"), i color identity,
//            t type line, o oracle text, p power, u toughness, l loyalty, k keywords [..], f legality per format ("l" legal,
//            "r" restricted, "b" banned, "n" not legal) in the order of `formats`.
//   prints:  rarity is c/u/r/m/s/b (common, uncommon, rare, mythic, special, bonus); flags: 1 = promo.
// The bulk file has one card per line (inside a JSON array), so it is read line by line instead of parsed whole (it is ~500 MB).
import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';

const OUT = process.argv[2] || 'site/cards.json';
const LOCAL = process.argv[3];
const UA = { 'User-Agent': 'BigBrotherComics-inventory/1.0', Accept: 'application/json;q=0.9,*/*;q=0.8' };

const FORMATS = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'commander', 'pauper', 'historic', 'timeless', 'explorer', 'alchemy', 'brawl', 'standardbrawl', 'oathbreaker', 'paupercommander', 'penny', 'duel', 'gladiator', 'premodern', 'predh', 'oldschool', 'future'];
const LEG = { legal: 'l', restricted: 'r', banned: 'b', not_legal: 'n' };
const RAR = { common: 'c', uncommon: 'u', rare: 'r', mythic: 'm', special: 's', bonus: 'b' };
const SKIP_LAYOUT = new Set(['art_series', 'vanguard', 'scheme', 'planar']);

// The bulk file may be plain JSON (one card per line inside [ ]), or JSON Lines, and may be gzip-compressed (Scryfall now lists a
// ".jsonl.gz" link). Whether it is compressed is decided from the file's first two bytes, so either way works.
async function open(stream) {
  const it = stream[Symbol.asyncIterator]();
  const first = await it.next();
  const gz = !first.done && first.value[0] === 0x1f && first.value[1] === 0x8b;
  const all = Readable.from((async function* () { if (!first.done) yield first.value; for (;;) { const n = await it.next(); if (n.done) return; yield n.value; } })(), { objectMode: false });
  const out = gz ? all.pipe(createGunzip()) : all;
  out.setEncoding('utf8');
  return out;
}
let input;
if (LOCAL) input = await open(createReadStream(LOCAL));
else {
  const meta = await (await fetch('https://api.scryfall.com/bulk-data', { headers: UA })).json();
  const entry = (meta.data || []).find(d => d.type === 'default_cards');
  if (!entry) throw new Error('Scryfall bulk-data list has no default_cards entry');
  const uri = entry.jsonl_download_uri || entry.download_uri;
  if (!uri) throw new Error('Scryfall default_cards entry has no download link (keys: ' + Object.keys(entry).join(',') + ')');
  console.log('Downloading', uri, `(${Math.round((entry.compressed_size || entry.size || 0) / 1e6)} MB)`);
  const r = await fetch(uri, { headers: UA });
  if (!r.ok) throw new Error('Scryfall returned HTTP ' + r.status);
  input = await open(Readable.fromWeb(r.body));
}

const oracles = [], oracleIdx = new Map(), prints = {};
let lines = 0, kept = 0, bad = 0;
const rl = createInterface({ input, crlfDelay: Infinity });
for await (let line of rl) {
  line = line.trim();
  if (line.length < 5) continue;                 // "[" and "]"
  if (line.endsWith(',')) line = line.slice(0, -1);
  lines++;
  let c;
  try { c = JSON.parse(line); } catch (e) { bad++; continue; }
  if (!c || !c.id || !c.set || SKIP_LAYOUT.has(c.layout)) continue;
  if (c.games && !c.games.includes('paper')) continue;       // digital-only (Arena / MTGO) printings are never in the store
  const faces = c.card_faces || [];
  const f0 = faces[0] || {};
  const oid = c.oracle_id || f0.oracle_id || c.name;
  let i = oracleIdx.get(oid);
  if (i === undefined) {
    const text = c.oracle_text !== undefined ? c.oracle_text : faces.map(f => f.oracle_text || '').join('\n//\n');
    const rec = {
      n: c.name,
      m: c.cmc || 0,
      c: (c.colors || f0.colors || []).join(''),
      i: (c.color_identity || []).join(''),
      t: c.type_line || f0.type_line || '',
      o: text || '',
      f: FORMATS.map(f => LEG[(c.legalities || {})[f]] || 'n').join(''),
    };
    const p = c.power ?? f0.power, u = c.toughness ?? f0.toughness, l = c.loyalty ?? f0.loyalty;
    if (p !== undefined) rec.p = p;
    if (u !== undefined) rec.u = u;
    if (l !== undefined) rec.l = l;
    if (c.keywords && c.keywords.length) rec.k = c.keywords;
    i = oracles.push(rec) - 1;
    oracleIdx.set(oid, i);
  }
  prints[c.id] = [i, c.set, c.collector_number, RAR[c.rarity] || 'c', c.released_at || '', c.promo ? 1 : 0];
  kept++;
}
console.log(`Read ${lines} cards (${bad} unreadable); kept ${kept} paper printings of ${oracles.length} cards`);
if (kept < 50000) throw new Error('Card data looks too small (' + kept + ' printings); not publishing it');
await writeFile(OUT, JSON.stringify({ built: new Date().toISOString(), formats: FORMATS, oracles, prints }));
console.log('Wrote', OUT);
