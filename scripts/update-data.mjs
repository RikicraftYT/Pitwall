/* ==========================================================
   Robot dei dati di Pitwall
   Scarica calendario, classifiche di sessione e classifica mondiale
   di MotoGP, Moto2, Moto3 e Superbike e li salva in data/ nel
   formato che l'app legge.

   Lo fa girare GitHub Actions ogni 15 minuti (.github/workflows/update-data.yml),
   ma si può lanciare anche a mano con Node 18 o più recente:

       node scripts/update-data.mjs                     tutti i campionati, anno in corso
       SERIES=motogp,sbk node scripts/update-data.mjs   solo alcuni
       YEAR=2026 node scripts/update-data.mjs           un anno preciso

   File prodotti, per ogni campionato:
       data/<campionato>/calendar.json      weekend e orari delle sessioni
       data/<campionato>/<weekend>.json     classifiche delle sessioni di quel weekend
       data/<campionato>/standings.json     classifica mondiale
   e in comune:
       data/status.json                     quando ha girato il robot e se ogni campionato è a posto
   Ognuno ha un gemello .js per aprire l'app con doppio clic.
   ========================================================== */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { motogpCalendar, motogpResultsReader, motogpStandings, motogpTeams, motogpConstructors } from './sources/motogp.mjs';
import { makerColor } from './lib/format.mjs';
import { sbkCalendar, sbkResultsReader, sbkStandings } from './sources/sbk.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const FORCED_YEAR = Number(process.env.YEAR) || null;

// La stagione nuova prende il posto della vecchia 14 giorni prima del primo weekend.
// Fino ad allora l'app mostra la stagione appena finita (con il campione e la classifica
// finale) e, se il calendario è già uscito, quando riparte quella nuova.
const SWITCH_BEFORE_MS = 14 * 24 * 3600e3;
const ONLY = process.env.SERIES ? process.env.SERIES.split(',') : null;

// Una classifica di sessione si considera definitiva 3 ore dopo la fine:
// da lì in poi non viene più riscaricata. Se dopo 3 giorni è ancora vuota
// (sessione annullata) si smette comunque di chiederla.
const FINAL_AFTER_MS = 3 * 3600e3;
const GIVE_UP_AFTER_MS = 3 * 24 * 3600e3;

const motoClass = classId => ({
  calendar: o => motogpCalendar({ ...o, classId }),
  reader: o => motogpResultsReader({ ...o, classId }),
  standings: o => motogpStandings({ ...o, classId }),
  teams: o => motogpTeams({ ...o, classId }),
  constructors: motogpConstructors,
  source: 'MotoGP.com',
});

const SOURCES = {
  motogp: motoClass('motogp'),
  moto2: motoClass('moto2'),
  moto3: motoClass('moto3'),
  sbk: {
    calendar: sbkCalendar, reader: sbkResultsReader, standings: sbkStandings, source: 'WorldSBK.com',
    // Nessun elenco squadre: il colore viene dal costruttore scritto nel nome
    teams: async () => name => (makerColor(name) ? { color: makerColor(name) } : null),
  },
};

/* ---------------- Rete ---------------- */

let requests = 0;
const memo = new Map();           // stessa richiesta nella stessa esecuzione = una sola volta
const sleep = ms => new Promise(r => setTimeout(r, ms));

function fetchJSON(url) {
  if (!memo.has(url)) memo.set(url, fetchWithRetry(url).catch(err => { memo.delete(url); throw err; }));
  return memo.get(url);
}

async function fetchWithRetry(url, tries = 3) {
  for (let i = 1; i <= tries; i++) {
    try {
      requests++;
      await sleep(150);                       // gentilezza verso i server
      const res = await fetch(url, { headers: { 'User-Agent': 'Pitwall personal app (GitHub Actions)', Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return await res.json();
    } catch (err) {
      if (i === tries) throw err;
      await sleep(1000 * i);
    }
  }
}

/* ---------------- File ---------------- */

let wroteData = false;      // in questa esecuzione è cambiato almeno un file di dati

async function readJSON(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; }
}

/**
 * Scrive solo se il contenuto è cambiato (così il robot non fa commit inutili).
 * Accanto a ogni .json scrive un gemello .js con gli stessi dati: il browser non
 * permette di leggere i .json da una pagina aperta con doppio clic (file://),
 * ma carica senza problemi uno <script>. Vedi js/api/paddock-data.js.
 */
async function writeIfChanged(path, data) {
  const prev = await readJSON(path);
  const jsPath = path.replace(/\.json$/, '.js');
  const strip = o => JSON.stringify({ ...o, updatedAt: undefined });
  const same = prev && strip(prev) === strip(data);
  if (same && (await readFile(jsPath).then(() => true, () => false))) return false;

  const full = same ? prev : { ...data, updatedAt: new Date().toISOString() };
  const key = relative(DATA, path).replace(/\\/g, '/').replace(/\.json$/, '');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(full, null, 1) + '\n');
  await writeFile(jsPath, `Paddock.receiveData(${JSON.stringify(key)}, ${JSON.stringify(full)});\n`);
  wroteData = true;
  return true;
}

/* ---------------- Lavoro per campionato ---------------- */

/** Colori delle squadre: si applicano a tutte le righe, anche alle classifiche già definitive */
function recolor(rows, colorOf, key) {
  for (const r of rows || []) {
    const c = colorOf(r[key]);
    if (c) r.color = c;
  }
}

/** Classifica squadre: unisce le righe della stessa squadra con sponsor diversi (es. Honda LCR) */
function mergeTeams(rows, teamOf) {
  const byName = new Map();
  for (const r of rows) {
    const key = teamOf(r.name)?.name || r.name;
    const same = byName.get(key);
    if (same) { same.points += Number(r.points) || 0; same.name = key; }
    else byName.set(key, { ...r, points: Number(r.points) || 0 });
  }
  return [...byName.values()]
    .sort((a, b) => b.points - a.points)
    .map((r, i) => ({ ...r, pos: i + 1, points: Math.round(r.points * 10) / 10 }));
}

/* ---------------- Quale stagione ---------------- */

/** Inizio del primo weekend: la prima sessione, o il giorno di inizio se gli orari non ci sono ancora */
function seasonStart(cal) {
  const times = cal.weekends.map(w => w.sessions[0]?.start || (w.dateStart && `${w.dateStart}T00:00:00Z`)).filter(Boolean);
  return times.length ? times.sort()[0] : null;
}

/** Calendario leggero di un anno, o null se non c'è (non ancora pubblicato o errore) */
async function lightCalendar(def, year) {
  try {
    const cal = await def.calendar({ year, fetchJSON, light: true });
    return cal.weekends.length ? cal : null;
  } catch {
    return null;
  }
}

/**
 * Sceglie la stagione da mostrare: la più recente già iniziata, o che inizia entro 14 giorni.
 * A gennaio, prima che esca il calendario nuovo, resta quella dell'anno prima.
 * Restituisce anche un riassunto della stagione successiva, se il suo calendario è già uscito.
 */
async function pickSeason(def) {
  const now = Date.now();
  let year = FORCED_YEAR;
  if (!year) {
    const y = new Date().getUTCFullYear();
    for (const cand of [y + 1, y, y - 1]) {
      const cal = await lightCalendar(def, cand);
      const start = cal && seasonStart(cal);
      if (start && new Date(start).getTime() - SWITCH_BEFORE_MS <= now) { year = cand; break; }
    }
    if (!year) year = y;
  }
  const calendar = await def.calendar({ year, fetchJSON });
  const nextCal = await lightCalendar(def, year + 1);
  const first = nextCal?.weekends[0];
  const next = first ? {
    season: String(year + 1),
    rounds: nextCal.weekends.length,
    start: seasonStart(nextCal),
    first: { name: first.name, country: first.country, dateStart: first.dateStart, dateEnd: first.dateEnd },
  } : null;
  return { year, calendar, next };
}

/**
 * Aggiorna un campionato.
 * @param prev  il suo stato nell'esecuzione precedente (data/status.json), per sapere
 *              quando è stato riscaricato il Mondiale l'ultima volta
 * @returns { active, standingsAt }  active = c'è un weekend in corso o vicino
 */
async function updateSeries(id, def, prev = {}) {
  const dir = join(DATA, id);
  const now = Date.now();
  const log = (...a) => console.log(`[${id}]`, ...a);

  /* Calendario */
  const { year, calendar, next: nextSeason } = await pickSeason(def);
  if (!calendar.weekends.length) throw new Error('calendario vuoto');
  log(`stagione ${year}${nextSeason ? `, prossima ${nextSeason.season} dal ${nextSeason.start.slice(0, 10)}` : ''}`);

  const teamOf = def.teams
    ? await def.teams({ year, fetchJSON }).catch(err => { log('elenco squadre non disponibile:', err.message); return null; })
    : null;
  const colorOf = teamOf && (name => teamOf(name)?.color);

  /* Classifiche di sessione */
  const read = def.reader({ year, fetchJSON });
  let recentRace = false;
  const winners = {};       // weekend -> [{ label, name }], per il calendario della stagione
  const raceRows = [];      // classifiche di gare e sprint, per il Mondiale costruttori
  const isRace = s => s.kind === 'race' || s.kind === 'sprint';

  for (const w of calendar.weekends) {
    const ended = w.sessions.filter(s => new Date(s.end).getTime() < now);
    if (!ended.length) continue;

    const path = join(dir, `${w.id}.json`);
    const prev = (await readJSON(path)) || { weekend: w.id, sessions: {} };
    const next = { weekend: w.id, sessions: { ...prev.sessions } };

    for (const s of ended) {
      // Gare e sprint salvate prima che le righe avessero punti e costruttore: si riscaricano una volta
      const old = prev.sessions[s.id];
      const missing = def.constructors && isRace(s) && old?.rows?.length > 0 && !('maker' in old.rows[0]);
      if (old?.final && !missing) continue;
      if (s.kind === 'race' || s.kind === 'sprint') recentRace = true;
      try {
        const rows = await read(w, s);
        const age = now - new Date(s.end).getTime();
        const final = (rows.length > 0 && age > FINAL_AFTER_MS) || age > GIVE_UP_AFTER_MS;
        next.sessions[s.id] = { final, source: def.source, rows };
      } catch (err) {
        log(`classifica ${w.id} ${s.id} non disponibile:`, err.message);
      }
    }
    if (colorOf) Object.values(next.sessions).forEach(s => recolor(s.rows, colorOf, 'team'));
    if (await writeIfChanged(path, next)) log(`classifiche ${w.id} aggiornate`);

    w.sessions.filter(isRace).forEach(s => { if (next.sessions[s.id]) raceRows.push(next.sessions[s.id].rows || []); });

    winners[w.id] = w.sessions
      .filter(s => s.kind === 'race')
      .map(s => ({ label: s.label, first: next.sessions[s.id]?.rows?.[0] }))
      .filter(x => String(x.first?.pos) === '1')
      .map(x => ({ label: x.label, name: x.first.name }));
  }

  /* Calendario (dopo le classifiche, perché contiene i vincitori).
     Quello pubblico non ha bisogno dei codici interni usati per le classifiche. */
  const publicCal = {
    ...calendar,
    next: nextSeason,
    weekends: calendar.weekends.map(({ code, ...w }) => ({
      ...w,
      ...(winners[w.id]?.length ? { winners: winners[w.id] } : {}),
      sessions: w.sessions.map(({ sourceId, srcKey, ...s }) => s),
    })),
  };
  if (await writeIfChanged(join(dir, 'calendar.json'), publicCal)) log('calendario aggiornato');

  /* Classifica mondiale: si riscarica se c'è stata da poco una gara, se manca,
     e comunque se l'ultima volta è stata più di 6 ore fa (per penalità o correzioni successive).
     L'ora dell'ultima volta sta in data/status.json: il robot non parte a orari fissi. */
  const standingsPath = join(dir, 'standings.json');
  let standingsAt = prev.standingsAt || null;
  const periodic = !standingsAt || now - new Date(standingsAt).getTime() > 6 * 3600e3;
  // Si parte dalla classifica appena scaricata o da quella salvata, si aggiungono colori,
  // squadre unite e costruttori, e si salva UNA volta sola: salvare prima la versione grezza
  // cambierebbe il file (e farebbe un commit) anche quando alla fine non cambia niente.
  let fresh = null;
  if (recentRace || periodic || !(await readJSON(standingsPath))) {
    try {
      fresh = { series: id, season: String(year), ...(await def.standings({ year, fetchJSON })) };
      standingsAt = new Date(now).toISOString();
    } catch (err) {
      log('classifica mondiale non disponibile:', err.message);
    }
  }

  const saved = fresh || (await readJSON(standingsPath));
  if (saved) {
    const { updatedAt, ...rest } = saved;
    if (teamOf) {
      const teams = rest.tables.find(tb => tb.id === 'teams');
      if (teams) teams.rows = mergeTeams(teams.rows, teamOf);
      // Squadre e case: il nome è in name; piloti: la squadra è in team
      rest.tables
        .filter(tb => tb.id !== 'constructors')
        .forEach(tb => recolor(tb.rows, colorOf, tb.id === 'teams' || tb.id === 'makers' ? 'name' : 'team'));
    }

    // Costruttori in fondo (dopo le squadre); solo se tutte le gare hanno già punti e costruttore
    if (def.constructors && raceRows.every(rows => rows.every(r => 'maker' in r))) {
      const rows = def.constructors(raceRows);
      if (rows.length) rest.tables = [...rest.tables.filter(tb => tb.id !== 'constructors'), { id: 'constructors', label: 'Costruttori', rows }];
    }
    if (await writeIfChanged(standingsPath, rest)) log('mondiale aggiornato');
  }

  // Weekend in corso o vicino (da un giorno e mezzo prima a un giorno dopo): il robot salva lo stato più spesso
  const active = calendar.weekends.some(w => w.sessions.some(s =>
    now > new Date(s.start).getTime() - 36 * 3600e3 && now < new Date(s.end).getTime() + 24 * 3600e3));
  return { active, standingsAt };
}

/* ---------------- Stato del robot (data/status.json) ---------------- */

// Lo stato si salva quando cambia qualcosa (un campionato va in errore o torna a posto),
// quando cambiano i dati (il commit c'è comunque), e altrimenti ogni ora nei weekend di gara
// e ogni 12 ore nel resto del tempo: così niente commit inutili, ma l'app sa sempre
// se il robot gira. I commit periodici tengono anche "vivo" il repository, e GitHub non
// sospende il workflow dopo 60 giorni senza attività.
const HEARTBEAT_ACTIVE_MS = 3600e3;
const HEARTBEAT_IDLE_MS = 12 * 3600e3;

async function writeStatus(prev, next) {
  const path = join(DATA, 'status.json');
  // Confronto senza gli orari: conta solo se qualcosa è andato in errore o è tornato a posto
  const shape = s => JSON.stringify(Object.entries(s.series || {}).map(([id, x]) => [id, x.error || null]).sort());
  const age = prev.run ? Date.now() - new Date(prev.run).getTime() : Infinity;
  const due = age >= (next.active ? HEARTBEAT_ACTIVE_MS : HEARTBEAT_IDLE_MS) - 5 * 60e3;   // 5 minuti di tolleranza
  if (!wroteData && !due && shape(prev) === shape(next)) return false;
  await writeFile(path, JSON.stringify(next, null, 1) + '\n');
  await writeFile(path.replace(/\.json$/, '.js'), `Paddock.receiveData("status", ${JSON.stringify(next)});\n`);
  return true;
}

/* ---------------- Avvio ---------------- */

let failures = 0;
const ids = Object.keys(SOURCES).filter(id => !ONLY || ONLY.includes(id));
const prevStatus = (await readJSON(join(DATA, 'status.json'))) || {};
const runAt = new Date().toISOString();
const status = { run: runAt, active: false, series: { ...(prevStatus.series || {}) } };

for (const id of ids) {
  const before = status.series[id] || {};
  try {
    const { active, standingsAt } = await updateSeries(id, SOURCES[id], before);
    status.active ||= active;
    status.series[id] = { ok: runAt, error: null, failingSince: null, standingsAt };
  } catch (err) {
    failures++;
    console.error(`[${id}] ERRORE:`, err.message);
    // ok resta l'ultima volta che ha funzionato
    status.series[id] = { ...before, error: String(err.message).slice(0, 200), failingSince: before.failingSince || runAt };
  }
}

if (await writeStatus(prevStatus, status)) console.log('stato del robot salvato');
console.log(`Fatto: ${requests} richieste, ${failures} campionati con errori.`);
// Esce con errore solo se non è riuscito niente, così GitHub ti avvisa per email
process.exit(failures === ids.length ? 1 : 0);
