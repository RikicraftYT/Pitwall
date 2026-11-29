/* ==========================================================
   Circuiti di Pitwall: sagome, dati tecnici e descrizioni.
   Crea data/circuits.json, che l'app usa nella scheda del circuito.

   Fonti (tutte libere, citate nell'app):
   - Elenco dei circuiti: calendari MotoGP, SBK e F1 (stagione in corso e successiva)
   - Dati tecnici: MotoGP.com per i circuiti MotoGP; per gli altri lunghezza
     da WorldSBK.com o dall'archivio f1-circuits, apertura e progettista da Wikidata
   - Sagome: archivio f1-circuits (licenza MIT) se c'è, altrimenti OpenStreetMap
     (ODbL): tra i tratti di pista intorno al circuito si sceglie il giro chiuso
     con la lunghezza più vicina a quella ufficiale (scripts/lib/outline.mjs)
   - Descrizione: le prime frasi della voce di Wikipedia (CC BY-SA), con link

   Lo fa girare GitHub Actions una volta al mese (.github/workflows/circuits.yml):
   OpenStreetMap e Wikipedia rifiutano spesso le richieste dai server cloud generici.
   Si può lanciare anche a mano: node scripts/build-circuits.mjs
   Riusa i dati già scaricati per i circuiti che conosce: FORCE=1 riscarica tutto.
   ========================================================== */

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { motogpCircuits } from './sources/motogp.mjs';
import { sbkCircuits } from './sources/sbk.mjs';
import { buildGraph, bestLoop, toSvgPath, distance } from './lib/outline.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'circuits.json');
const FORCE = process.env.FORCE === '1';
const UA = 'Pitwall personal app (https://github.com/RikicraftYT/Pitwall)';
const SAME_PLACE_M = 3000;       // due nomi a meno di 3 km sono lo stesso circuito
// Versione del disegno delle sagome: se cambia il modo di disegnarle (scripts/lib/outline.mjs),
// si aumenta e le sagome già salvate vengono ricalcolate
const OUTLINE_VERSION = 2;

const F1_GEOJSON = 'https://raw.githubusercontent.com/bacinger/f1-circuits/master/f1-circuits.geojson';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const WIKIDATA = 'https://query.wikidata.org/sparql';
const RACE_TRACK = 'Q2338524';   // Wikidata: "autodromo"
// Tempo massimo per le richieste esterne: poi si salva quello che c'è
// (i circuiti mancanti si completano al giro successivo, quelli fatti si riusano)
const DEADLINE = Date.now() + 20 * 60e3;
const late = () => Date.now() > DEADLINE;

/* ---------------- Rete ---------------- */

const sleep = ms => new Promise(r => setTimeout(r, ms));
const memo = new Map();

async function fetchJSON(url, opts = {}) {
  const key = url + (opts.body || '');
  if (memo.has(key)) return memo.get(key);
  let last;
  for (let i = 1; i <= 3; i++) {
    try {
      await sleep(opts.delay ?? 300);
      const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(opts.timeout ?? 60e3),
        headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) } });
      if (res.status === 429) throw new Error('HTTP 429 (troppe richieste)');
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url.slice(0, 80)}`);
      const data = await res.json();
      memo.set(key, data);
      return data;
    } catch (err) {
      last = err;
      await sleep(2000 * i);
    }
  }
  throw last;
}

async function sparql(query) {
  const url = `${WIKIDATA}?query=${encodeURIComponent(query)}`;
  const data = await fetchJSON(url, { headers: { Accept: 'application/sparql-results+json' }, delay: 1000 });
  return data.results.bindings.map(b => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
}

/* ---------------- Elenco dei circuiti ---------------- */

async function readJSON(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; }
}

/** Stagioni da coprire: quella mostrata dall'app e la successiva */
async function seasons() {
  const cal = await readJSON(join(ROOT, 'data', 'motogp', 'calendar.json'));
  const y = Number(cal?.season) || new Date().getUTCFullYear();
  return [y, y + 1];
}

async function f1Circuits(year) {
  const data = await fetchJSON(`https://api.jolpi.ca/ergast/f1/${year}/circuits.json?limit=100`);
  return (data.MRData.CircuitTable.Circuits || []).map(c => ({
    name: c.circuitName,
    country: null,
    lat: Number(c.Location?.lat), lng: Number(c.Location?.long),
  }));
}

/** Tutti i nomi di circuito dei calendari, con quello che ogni fonte sa */
async function collect() {
  const entries = [];
  for (const year of await seasons()) {
    for (const [series, get] of [['motogp', motogpCircuits], ['sbk', sbkCircuits], ['f1', ({ year }) => f1Circuits(year)]]) {
      try {
        (await get({ year, fetchJSON })).forEach(c => entries.push({ ...c, series }));
      } catch (err) {
        console.log(`[${series} ${year}] circuiti non disponibili: ${err.message}`);
      }
    }
  }
  return entries;
}

/* ---------------- Coordinate e raggruppamento ---------------- */

const STOP = new Set(['circuit', 'circuito', 'circuit', 'autodromo', 'autódromo', 'international', 'internacional', 'internazionale',
  'grand', 'prix', 'gp', 'world', 'track', 'park', 'motor', 'motorsport', 'speedway', 'de', 'do', 'del', 'di', 'the', 'la', 'and', 'raceway', 'ring']);
const tokens = s => new Set(String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP.has(w)));
const overlap = (a, b) => { const A = tokens(a), B = tokens(b); return [...A].some(w => B.has(w)); };

/** Coordinate per i circuiti che non le hanno (SBK): da un altro calendario con nome simile, o da Wikidata */
async function locate(entries) {
  const known = entries.filter(e => Number.isFinite(e.lat) && Number.isFinite(e.lng));
  for (const e of entries.filter(x => !Number.isFinite(x.lat))) {
    const names = [e.name, ...(e.altNames || [])];
    const hit = known.find(k => (!e.country || !k.country || k.country === e.country) && names.some(n => overlap(n, k.name)));
    if (hit) { e.lat = hit.lat; e.lng = hit.lng; continue; }
    for (const n of names) {
      try {
        const rows = await sparql(`SELECT ?item ?loc WHERE {
          SERVICE wikibase:mwapi { bd:serviceParam wikibase:api "EntitySearch"; wikibase:endpoint "www.wikidata.org";
            mwapi:search ${JSON.stringify(n)}; mwapi:language "en". ?item wikibase:apiOutputItem mwapi:item. }
          ?item wdt:P625 ?loc . ?item wdt:P31/wdt:P279* wd:${RACE_TRACK} . } LIMIT 1`);
        const m = rows[0] && /Point\(([-\d.]+) ([-\d.]+)\)/.exec(rows[0].loc);
        if (m) { e.lng = Number(m[1]); e.lat = Number(m[2]); break; }
      } catch (err) {
        console.log(`[wikidata] ${n}: ${err.message}`);
      }
    }
    if (!Number.isFinite(e.lat)) console.log(`senza coordinate: ${e.name} (${e.series})`);
  }
}

/** Raggruppa i nomi dello stesso circuito (a meno di 3 km) */
function group(entries) {
  const groups = [];
  const rank = { motogp: 0, f1: 1, sbk: 2 };
  for (const e of entries.filter(x => Number.isFinite(x.lat)).sort((a, b) => rank[a.series] - rank[b.series])) {
    const g = groups.find(x => distance({ lat: x.lat, lon: x.lng }, { lat: e.lat, lon: e.lng }) < SAME_PLACE_M);
    if (g) g.entries.push(e);
    else groups.push({ lat: e.lat, lng: e.lng, entries: [e] });
  }
  return groups;
}

const slug = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/* ---------------- Sagome ---------------- */

let f1Features = null;
async function f1Outline(g) {
  if (!f1Features) {
    try { f1Features = (await fetchJSON(F1_GEOJSON)).features; } catch (err) { console.log('[f1-circuits]', err.message); f1Features = []; }
  }
  for (const f of f1Features) {
    const pts = f.geometry.coordinates.map(([lon, lat]) => ({ lat, lon }));
    const c = pts.reduce((s, p) => ({ lat: s.lat + p.lat / pts.length, lon: s.lon + p.lon / pts.length }), { lat: 0, lon: 0 });
    if (distance(c, { lat: g.lat, lon: g.lng }) < SAME_PLACE_M) return { points: pts, length: f.properties.length || null };
  }
  return null;
}

/**
 * Sagome da OpenStreetMap per più circuiti con una richiesta sola (i server sono spesso
 * carichi: meglio una richiesta grande che tante piccole).
 * @param list [{ g, target }]
 * @returns Map g -> giro trovato | null (nessun giro adatto); assente se OpenStreetMap non ha risposto
 */
async function osmOutlines(list) {
  const out = new Map();
  if (!list.length) return out;
  const areas = list.map(({ g }) => `way["highway"="raceway"](around:2500,${g.lat},${g.lng});`).join('');
  const q = `[out:json][timeout:180];(${areas});out body geom;`;
  let ways = null;
  for (const url of OVERPASS) {
    if (late()) break;
    try {
      const data = await fetchJSON(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), timeout: 200e3,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, delay: 1500 });
      ways = data.elements || [];
      break;
    } catch (err) {
      console.log(`[overpass] ${url}: ${err.message}`);
    }
  }
  if (!ways) return out;
  for (const { g, target } of list) {
    // I tratti di questo circuito: almeno un punto entro 2,5 km dal centro
    const near = ways.filter(w => w.geometry?.some(p => distance(p, { lat: g.lat, lon: g.lng }) < 2600));
    out.set(g, bestLoop(buildGraph(near), target));
  }
  return out;
}

/* ---------------- Wikidata e Wikipedia ---------------- */

/** Autodromo su Wikidata cercato per nome; se è entro 50 km dalle coordinate note, le corregge */
async function searchTrack(g, names) {
  // Varianti: il nome, il nome senza la prima parola (spesso lo sponsor: "Pertamina Mandalika
  // International Circuit" non si trova, "Mandalika International Circuit" sì), con "circuit" in fondo
  const variants = n => { const w = n.split(/\s+/); return w.length > 2 ? [n, w.slice(1).join(' ')] : [n]; };
  const queries = [...new Set(names.flatMap(variants).flatMap(n => [n, `${n} circuit`]))];
  for (const q of queries) {
    const rows = await sparql(`SELECT ?item ?loc WHERE {
      SERVICE wikibase:mwapi { bd:serviceParam wikibase:api "EntitySearch"; wikibase:endpoint "www.wikidata.org";
        mwapi:search ${JSON.stringify(q)}; mwapi:language "en"; mwapi:limit "10". ?item wikibase:apiOutputItem mwapi:item. }
      ?item wdt:P625 ?loc . ?item wdt:P31/wdt:P279* wd:${RACE_TRACK} . } LIMIT 5`);
    for (const r of rows) {
      const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(r.loc);
      if (!m) continue;
      const p = { lat: Number(m[2]), lon: Number(m[1]) };
      if (distance(p, { lat: g.lat, lon: g.lng }) < 50000) return p;
    }
  }
  return null;
}

/**
 * Autodromo su Wikidata vicino al circuito. Le coordinate delle fonti a volte sono quelle
 * della città (Le Mans, Mandalika): se vicino non c'è niente, lo si cerca per nome e,
 * se è entro 50 km, si spostano le coordinate sull'autodromo (servono anche alla sagoma).
 */
async function wikidataInfo(g, names) {
  let rows = await wikidataAround(g);
  if (!rows.length) {
    const p = await searchTrack(g, names);
    if (p) {
      console.log(`  coordinate corrette: ${g.lat},${g.lng} -> ${p.lat},${p.lon}`);
      g.lat = p.lat; g.lng = p.lon;
      rows = await wikidataAround(g);
    }
  }
  return pick(rows);
}

async function wikidataAround(g) {
  return sparql(`SELECT ?item ?open ?inception ?archLabel ?it ?en ?dist WHERE {
    SERVICE wikibase:around { ?item wdt:P625 ?loc . bd:serviceParam wikibase:center "Point(${g.lng} ${g.lat})"^^geo:wktLiteral;
      wikibase:radius "3"; wikibase:distance ?dist }
    ?item wdt:P31/wdt:P279* wd:${RACE_TRACK} .
    OPTIONAL { ?item wdt:P1619 ?open } OPTIONAL { ?item wdt:P571 ?inception } OPTIONAL { ?item wdt:P84 ?arch }
    OPTIONAL { ?it schema:about ?item; schema:isPartOf <https://it.wikipedia.org/> }
    OPTIONAL { ?en schema:about ?item; schema:isPartOf <https://en.wikipedia.org/> }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "it,en". } } ORDER BY ?dist LIMIT 1`);
}

function pick(rows) {
  const r = rows[0];
  if (!r) return null;
  const year = s => (s ? Number(s.slice(0, 4)) : null);
  return { qid: r.item.split('/').pop(), opened: year(r.open) || year(r.inception), designer: r.archLabel && !/^Q\d+$/.test(r.archLabel) ? r.archLabel : null, it: r.it || null, en: r.en || null };
}

/** Prime frasi della voce di Wikipedia (italiano se c'è, altrimenti inglese) */
async function wikiSummary(pageUrl) {
  const m = /^https:\/\/(it|en)\.wikipedia\.org\/wiki\/(.+)$/.exec(pageUrl || '');
  if (!m) return null;
  const [, lang, title] = m;
  const data = await fetchJSON(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${title}`, { delay: 1000 });
  if (!data.extract) return null;
  // Al massimo tre frasi, circa 450 caratteri
  const sentences = data.extract.match(/[^.!?]+[.!?]+(\s|$)/g) || [data.extract];
  let text = '';
  for (const s of sentences) { if ((text + s).length > 450 && text) break; text += s; }
  return { lang, title: data.title, extract: text.trim(), url: data.content_urls?.desktop?.page || pageUrl };
}

/* ---------------- Avvio ---------------- */

const previous = (await readJSON(OUT))?.circuits || [];
const entries = await collect();
await locate(entries);
const groups = group(entries);
console.log(`${entries.length} nomi, ${groups.length} circuiti`);

const circuits = [];
const needOsm = [];       // circuiti a cui cercare la sagoma su OpenStreetMap (tutti insieme, alla fine)
for (const g of groups) {
  const main = g.entries[0];
  const id = slug(main.name);
  const names = [...new Set(g.entries.flatMap(e => [e.name, ...(e.altNames || [])]))];
  const old = previous.find(c => c.id === id) || {};
  const mgp = g.entries.find(e => e.series === 'motogp');
  const length = mgp?.length || g.entries.find(e => e.length)?.length || null;
  const c = { id, name: main.name, names, country: g.entries.find(e => e.country)?.country || null };

  // Wikidata: autodromo vicino (e coordinate corrette se erano quelle della città)
  let wd = null;
  if ((FORCE || !old.wikidata) && !late()) {
    try { wd = await wikidataInfo(g, names); } catch (err) { console.log(`[wikidata] ${c.name}: ${err.message}`); }
  }
  // Coordinate: quelle corrette da Wikidata in questo giro, o quelle già corrette in passato
  if (!wd && old.lat != null && distance({ lat: old.lat, lon: old.lng }, { lat: g.lat, lon: g.lng }) < 50000) { g.lat = old.lat; g.lng = old.lng; }
  c.lat = g.lat; c.lng = g.lng;
  c.wikidata = wd?.qid || old.wikidata || null;
  c.wikiPage = wd?.it || wd?.en || old.wikiPage || null;

  // Sagoma: già fatta, dall'archivio f1-circuits, o più avanti da OpenStreetMap
  let outline = !FORCE && old.outline?.v === OUTLINE_VERSION ? old.outline : null;
  let f1len = null;
  if (!outline) {
    const f1 = await f1Outline(g);
    if (f1) { outline = { ...toSvgPath(f1.points), source: 'f1-circuits', v: OUTLINE_VERSION }; f1len = f1.length; }
    else if (length) needOsm.push({ g, target: length, c });
  }
  c.outline = outline;

  // Dati tecnici: MotoGP.com, altrimenti Wikidata (più la lunghezza da SBK o f1-circuits)
  c.facts = mgp
    ? { ...mgp.facts, source: 'MotoGP.com' }
    : { length: length || f1len || old.facts?.length || null, opened: wd?.opened ?? old.facts?.opened ?? null, designer: wd?.designer ?? old.facts?.designer ?? null, source: 'Wikidata' };

  // Descrizione da Wikipedia
  let wiki = !FORCE && old.wiki ? old.wiki : null;
  if (!wiki && c.wikiPage && !late()) {
    try { wiki = await wikiSummary(c.wikiPage); } catch (err) { console.log(`[wikipedia] ${c.name}: ${err.message}`); }
  }
  c.wiki = wiki;
  circuits.push(c);
}

// Sagome da OpenStreetMap, tutte con una richiesta
const loops = await osmOutlines(needOsm);
for (const { g, c } of needOsm) {
  const loop = loops.get(g);
  if (loop) c.outline = { ...toSvgPath(loop.points), source: 'openstreetmap', v: OUTLINE_VERSION };
}
circuits.forEach(c => console.log(`${c.name}: sagoma ${c.outline ? c.outline.source : 'no'}, wikipedia ${c.wiki ? c.wiki.lang : 'no'}`));
if (late()) console.log('Tempo scaduto: i circuiti mancanti si completano al prossimo giro.');

const out = {
  sources: {
    outlines: { 'f1-circuits': 'f1-circuits di Tomislav Bacinger (MIT)', openstreetmap: '© OpenStreetMap contributors (ODbL)' },
    text: 'Wikipedia (CC BY-SA 4.0)',
  },
  circuits: circuits.sort((a, b) => a.id.localeCompare(b.id)),
};
const prevText = JSON.stringify({ ...(await readJSON(OUT)), updatedAt: undefined });
if (prevText !== JSON.stringify({ ...out, updatedAt: undefined })) {
  await writeFile(OUT, JSON.stringify({ ...out, updatedAt: new Date().toISOString() }, null, 1) + '\n');
  console.log('data/circuits.json aggiornato');
} else {
  console.log('Nessuna novità.');
}
