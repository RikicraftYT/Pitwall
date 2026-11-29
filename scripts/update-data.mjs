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
   ========================================================== */

import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { motogpCalendar, motogpResultsReader, motogpStandings, motogpTeams, motogpConstructors } from './sources/motogp.mjs';
import { makerColor } from './lib/format.mjs';
import { chooseSeason } from './lib/season.mjs';
import { buildProgress, buildTotals } from './lib/progress.mjs';
import { sbkCalendar, sbkResultsReader, sbkStandings } from './sources/sbk.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const FORCED_YEAR = Number(process.env.YEAR) || null;
const ONLY = process.env.SERIES ? process.env.SERIES.split(',') : null;

// Una classifica di sessione si considera definitiva 3 ore dopo la fine:
// da lì in poi non viene più riscaricata. Se dopo 3 giorni è ancora vuota
// (sessione annullata) si smette comunque di chiederla.
const FINAL_AFTER_MS = 3 * 3600e3;

// Versione delle classifiche di sessione: se si aggiungono campi (distacchi, giro più veloce...)
// si aumenta, e le classifiche già salvate si riscaricano, al massimo STALE_PER_RUN per giro
// del robot (così non supera il tempo massimo del workflow)
const ROWS_VERSION = 2;
const STALE_PER_RUN = 120;
let staleBudget = STALE_PER_RUN;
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

/** Scrive solo se il contenuto è cambiato (così il robot non fa commit inutili) */
async function writeIfChanged(path, data) {
  const prev = await readJSON(path);
  const strip = o => JSON.stringify({ ...o, updatedAt: undefined });
  if (prev && strip(prev) === strip(data)) return false;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ ...data, updatedAt: new Date().toISOString() }, null, 1) + '\n');
  wroteData = true;
  return true;
}

/**
 * Cancella i vecchi gemelli .js dei file di dati: servivano ad aprire l'app con
 * doppio clic, modalità che non c'è più. Dopo il primo giro non trova più niente.
 */
async function removeOldTwins(dir = DATA) {
  let n = 0;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) n += await removeOldTwins(p);
    else if (entry.name.endsWith('.js')) { await unlink(p); n++; }
  }
  return n;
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

/* ---------------- Quale stagione (scripts/lib/season.mjs) ---------------- */

const pickSeason = def => chooseSeason(def, { fetchJSON, forcedYear: FORCED_YEAR });

/**
 * Aggiorna un campionato.
 * @param prev  il suo stato nell'esecuzione precedente (data/status.json), per sapere
 *              quando è stato riscaricato il Mondiale l'ultima volta
 * @returns { active, standingsAt }  active = c'è un weekend in corso o vicino
 */
async function updateSeries(id, def, prev = {}) {
  const prevStatus = prev;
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
  const progressRounds = []; // gare e sprint di ogni weekend, per l'andamento del Mondiale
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
      const stale = old?.final && old.v !== ROWS_VERSION;
      // Classifica ufficiale cambiata dopo le gare (squalifiche, penalità): si riscaricano
      // gare e sprint dei weekend finiti negli ultimi 7 giorni (prev.recheck, da data/status.json)
      const lastEnd = Math.max(...w.sessions.map(x => new Date(x.end).getTime()));
      const recheck = prevStatus.recheck && isRace(s) && old?.final && now - lastEnd < 7 * 24 * 3600e3;
      if (old?.final && !missing && !stale && !recheck) continue;
      if (stale && !missing && staleBudget-- <= 0) continue;
      if (s.kind === 'race' || s.kind === 'sprint') recentRace = true;
      try {
        const got = await read(w, s);
        const { rows, ...extra } = Array.isArray(got) ? { rows: got } : got;
        const age = now - new Date(s.end).getTime();
        const final = (rows.length > 0 && age > FINAL_AFTER_MS) || age > GIVE_UP_AFTER_MS;
        // fastestLap / lapRecord solo se ci sono
        Object.keys(extra).forEach(k => { if (extra[k] == null) delete extra[k]; });
        next.sessions[s.id] = { final, v: ROWS_VERSION, source: def.source, rows, ...extra };
      } catch (err) {
        log(`classifica ${w.id} ${s.id} non disponibile:`, err.message);
      }
    }
    if (colorOf) Object.values(next.sessions).forEach(s => recolor(s.rows, colorOf, 'team'));
    if (await writeIfChanged(path, next)) log(`classifiche ${w.id} aggiornate`);

    w.sessions.filter(isRace).forEach(s => { if (next.sessions[s.id]) raceRows.push(next.sessions[s.id].rows || []); });
    progressRounds.push({ round: w.round, id: w.id, name: w.name,
      sessions: w.sessions.filter(isRace).map(s => ({ label: s.label, kind: s.kind, rows: next.sessions[s.id]?.rows })) });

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

  /* Andamento del Mondiale piloti (grafico e scheda del pilota nell'app) */
  const progress = buildProgress(progressRounds, id === 'sbk');
  // Squadre e costruttori, con le stesse regole delle classifiche del Mondiale (SBK: la fonte non dice
  // che moto guida ogni pilota, quindi niente andamento per le case)
  progress.groups = {};
  const officialTables = (await readJSON(standingsPath))?.tables || [];
  const officialOf = tid => officialTables.find(t => t.id === tid)?.rows || [];
  if (teamOf && id !== 'sbk') {
    // Il nome della squadra nelle gare cambia con gli sponsor ("Trackhouse MotoGP Team" →
    // "SuperFile Trackhouse MotoGP Team"): si abbina alla squadra del Mondiale con più parole in comune
    const official = officialOf('teams');
    const keyOf = row => matchName(teamOf(row.team)?.name || row.team, official.map(r => r.name));
    progress.groups.teams = alignToOfficial(buildTotals(progressRounds, keyOf, 'sum'), official, log, 'squadre');
  }
  if (def.constructors) {
    progress.groups.constructors = alignToOfficial(buildTotals(progressRounds, row => row.maker || null, 'best'), officialOf('constructors'), log, 'costruttori')
      .map(g => ({ ...g, color: makerColor(g.name) || g.color }));
  }

  // Controllo: i punti sommati gara per gara coincidono con la classifica ufficiale?
  // Se sì, la classifica contiene esattamente le gare di cui abbiamo i risultati: l'app lo usa
  // per sapere quante gare restano (titolo deciso, chi è ancora in corsa) senza aspettare.
  // Le gare finite da più di 3 giorni senza risultati (annullate) contano come già fatte.
  const official = (await readJSON(standingsPath))?.tables?.[0]?.rows || [];
  const byName = new Map(progress.riders.map(r => [r.name, r.points]));
  const wrong = official.filter(o => Math.abs((byName.get(o.name) ?? 0) - (Number(o.points) || 0)) > 0.01);
  wrong.slice(0, 3).forEach(o => log(`andamento: ${o.name} ${byName.get(o.name) ?? 0} punti, in classifica ${o.points}`));
  const includes = official.length && !wrong.length
    ? progressRounds.flatMap(r => r.sessions
        .map((s, k) => ({ s, k, src: calendar.weekends.find(w => w.id === r.id)?.sessions.filter(isRace)[k] }))
        .filter(({ s, src }) => s.rows?.length || (src && now - new Date(src.end).getTime() > GIVE_UP_AFTER_MS))
        .map(({ src }) => `${r.id}:${src.id}`))
    : null;
  if (await writeIfChanged(join(dir, 'progress.json'), { series: id, season: String(year), ...progress, includes })) log('andamento aggiornato');

  // Weekend in corso o vicino (da un giorno e mezzo prima a un giorno dopo): il robot salva lo stato più spesso
  const active = calendar.weekends.some(w => w.sessions.some(s =>
    now > new Date(s.start).getTime() - 36 * 3600e3 && now < new Date(s.end).getTime() + 24 * 3600e3));
  // Somme diverse dalla classifica ufficiale: al prossimo giro si ricontrollano le ultime gare
  return { active, standingsAt, recheck: !!(official.length && wrong.length) };
}

/* ---------------- Andamento di squadre e costruttori ---------------- */

const NAME_STOP = new Set(['team', 'racing', 'motogp', 'moto2', 'moto3', 'gp', 'the', 'factory']);
const nameWords = s => new Set(String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^a-z0-9]+/).filter(w => w.length > 1 && !NAME_STOP.has(w)));

/** Il nome del Mondiale con più parole in comune (a pari merito o senza parole in comune: il nome com'è) */
function matchName(name, officials) {
  if (officials.includes(name)) return name;
  const w = nameWords(name);
  const scored = officials.map(o => ({ o, n: [...nameWords(o)].filter(x => w.has(x)).length })).sort((a, b) => b.n - a.n);
  return scored[0]?.n > 0 && scored[0].n !== scored[1]?.n ? scored[0].o : name;
}

/**
 * Allinea l'andamento al totale ufficiale. Piccole differenze (fino al 5%) vengono da piloti
 * sostitutivi o wildcard che le classifiche di gara attribuiscono a un'altra squadra: la curva
 * si riporta in proporzione sul totale ufficiale. Differenze più grandi: la squadra non si
 * disegna (meglio niente linea che una linea sbagliata). Chi non è nel Mondiale (wildcard) si toglie.
 */
function alignToOfficial(groups, official, log, what) {
  const out = [];
  for (const g of groups) {
    const o = official.find(r => r.name === g.name);
    if (!o) continue;
    const target = Number(o.points) || 0;
    if (Math.abs(g.points - target) < 0.01) { out.push(g); continue; }
    const diff = Math.abs(g.points - target) / Math.max(target, 1);
    if (diff <= 0.05 && g.points > 0) {
      const k = target / g.points;
      out.push({ ...g, points: target, cum: g.cum.map(v => Math.round(v * k * 10) / 10), aligned: true });
    } else {
      log(`andamento ${what}: ${g.name} ${g.points} punti, nel Mondiale ${target}: non si disegna`);
    }
  }
  return out;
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
  const shape = s => JSON.stringify(Object.entries(s.series || {}).map(([id, x]) => [id, x.error || null, !!x.recheck]).sort());
  const age = prev.run ? Date.now() - new Date(prev.run).getTime() : Infinity;
  const due = age >= (next.active ? HEARTBEAT_ACTIVE_MS : HEARTBEAT_IDLE_MS) - 5 * 60e3;   // 5 minuti di tolleranza
  if (!wroteData && !due && shape(prev) === shape(next)) return false;
  await writeFile(path, JSON.stringify(next, null, 1) + '\n');
  return true;
}

/* ---------------- Avvio ---------------- */

let failures = 0;
const ids = Object.keys(SOURCES).filter(id => !ONLY || ONLY.includes(id));
const removed = await removeOldTwins();
if (removed) { console.log(`cancellati ${removed} vecchi file .js in data/`); wroteData = true; }
const prevStatus = (await readJSON(join(DATA, 'status.json'))) || {};
const runAt = new Date().toISOString();
const status = { run: runAt, active: false, series: { ...(prevStatus.series || {}) } };

for (const id of ids) {
  const before = status.series[id] || {};
  try {
    const { active, standingsAt, recheck } = await updateSeries(id, SOURCES[id], before);
    status.active ||= active;
    status.series[id] = { ok: runAt, error: null, failingSince: null, standingsAt, ...(recheck ? { recheck: true } : {}) };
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
