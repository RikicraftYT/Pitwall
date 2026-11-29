/* ==========================================================
   Campionato: Formula 1
   Unisce Jolpica (calendario + qualifiche/sprint/gara) e
   OpenF1 (tutte le sessioni, prove libere comprese).
   Rispetta il "contratto" dei campionati descritto in registry.js.
   ========================================================== */

(function () {
  const { MIN, H, DAY } = Paddock.config;
  const U = Paddock.utils;
  const jolpica = Paddock.api.jolpica;
  const openf1 = Paddock.api.openf1;

  // Sessioni del weekend: chiave Jolpica, etichetta, nome OpenF1, tipo, durata stimata (min)
  const SESSIONS = [
    { key: 'FirstPractice',    label: 'Libere 1',          of1: 'Practice 1',        kind: 'practice',   dur: 60 },
    { key: 'SecondPractice',   label: 'Libere 2',          of1: 'Practice 2',        kind: 'practice',   dur: 60 },
    { key: 'ThirdPractice',    label: 'Libere 3',          of1: 'Practice 3',        kind: 'practice',   dur: 60 },
    { key: 'SprintQualifying', label: 'Qualifiche Sprint', of1: 'Sprint Qualifying', kind: 'sprintQuali', dur: 45 },
    { key: 'Sprint',           label: 'Sprint',            of1: 'Sprint',            kind: 'sprint',     dur: 60 },
    { key: 'Qualifying',       label: 'Qualifiche',        of1: 'Qualifying',        kind: 'quali',      dur: 60 },
  ];
  const RACE = { key: 'Race', label: 'Gara', of1: 'Race', kind: 'race', dur: 120 };

  // Colori squadra quando i dati arrivano da Jolpica (OpenF1 li fornisce già)
  const TEAM_COLORS = {
    red_bull: '#3671C6', ferrari: '#E8002D', mercedes: '#27F4D2', mclaren: '#FF8000',
    aston_martin: '#229971', alpine: '#0093CC', williams: '#64C4FF', rb: '#6692FF',
    sauber: '#52E252', audi: '#BB0A30', haas: '#B6BABD', cadillac: '#C9C9C9',
  };

  /* ---------------- Calendario ---------------- */

  function toWeekend(race) {
    const sessions = [];
    for (const s of SESSIONS) {
      const info = race[s.key];
      if (info) sessions.push(makeSession(s, info.date, info.time));
    }
    sessions.push(makeSession(RACE, race.date, race.time));
    sessions.sort((a, b) => a.start - b.start);

    const loc = race.Circuit?.Location || {};
    const country = U.country(loc.country);
    return {
      id: `f1-${race.season}-${race.round}`,
      round: Number(race.round),
      name: race.raceName,
      country: country.name,
      flag: country.flag,
      city: loc.locality || '',
      circuit: race.Circuit?.circuitName || '',
      dateStart: race.FirstPractice?.date || race.date,
      dateEnd: race.date,
      sessions,
    };
  }

  function makeSession(def, date, time) {
    const start = U.toDate(date, time);
    return {
      id: def.key,
      label: def.label,
      kind: def.kind,
      of1: def.of1,
      start,
      end: new Date(start.getTime() + def.dur * MIN),
      tbc: !time,               // orario non ancora confermato
    };
  }

  // Come per il robot: la stagione nuova prende il posto della vecchia 14 giorni prima del primo GP
  const SWITCH_BEFORE = 14 * DAY;

  /** Riassunto della stagione successiva per l'app, o null se il calendario non c'è */
  function nextSummary(season, weekends) {
    const w = weekends[0];
    if (!w) return null;
    return { season, rounds: weekends.length, start: U.weekendStart(w), weekendName: w.name, country: w.country, flag: w.flag };
  }

  async function getCalendar() {
    const cur = await jolpica.calendar(6 * H);
    let main = cur, weekends = cur.races.map(toWeekend), next = null;
    const now = Date.now();
    const notYet = !weekends.length || U.weekendStart(weekends[0]) - SWITCH_BEFORE > now;

    if (notYet && Number(cur.season) > 1950) {
      // Gennaio-febbraio: "current" è già l'anno nuovo, ma conviene mostrare la stagione appena finita
      const prev = await jolpica.season(Number(cur.season) - 1, 12 * H).catch(() => null);
      if (prev?.races.length) {
        next = nextSummary(cur.season, weekends);
        main = prev;
        weekends = prev.races.map(toWeekend);
      }
    }
    const last = weekends[weekends.length - 1];
    if (!next && last && U.weekendEnd(last) < now) {
      // Stagione finita: c'è già il calendario della prossima?
      const nx = await jolpica.season(Number(main.season) + 1, 12 * H).catch(() => null);
      if (nx) next = nextSummary(nx.season, nx.races.map(toWeekend));
    }

    // I vincitori servono solo al calendario della stagione: se non arrivano, pazienza
    const winners = await jolpica.winners(main.season, H).catch(() => ({}));
    weekends.forEach(w => { if (winners[w.round]) w.winners = [{ label: 'Gara', name: winners[w.round] }]; });
    return { season: main.season, weekends, next, fetchedAt: main.fetchedAt };
  }

  /* ---------------- Classifiche ---------------- */

  async function getResults(season, weekend, session) {
    const endedAgo = Date.now() - session.end.getTime();
    const settled = endedAgo > DAY;              // dopo un giorno i risultati non cambiano più
    const ttl = settled ? 30 * DAY : 3 * MIN;

    // 1) OpenF1: copre tutte le sessioni
    try {
      const all = await openf1.sessions(season, settled ? 7 * DAY : 10 * MIN);
      const match = openf1.findSession(all, session.of1, session.start);
      if (match) {
        const [res, drivers] = await Promise.all([
          openf1.sessionResult(match.session_key, ttl),
          openf1.drivers(match.session_key, ttl),
        ]);
        if (res.length) {
          const rows = fromOpenF1(res, drivers, session.kind);
          // Gara e sprint: griglia e giro più veloce ci sono solo su Jolpica (se è già aggiornata)
          const jr = await jolpicaFor(season, weekend, session, ttl).catch(() => null);
          return { rows: jr ? mergeJolpica(rows, jr, session.kind) : rows, source: jr ? 'OpenF1 e Jolpica' : 'OpenF1', fastestLap: jr ? fastestOf(jr, session.kind) : null };
        }
      }
    } catch (e) {
      console.warn('[F1] OpenF1 non disponibile, passo a Jolpica', e);
    }

    // 2) Jolpica: solo qualifiche, sprint e gara
    const race = await jolpicaFor(season, weekend, session, ttl);
    if (!race) return { rows: [], source: null };
    return { rows: fromJolpica(race, session.kind), source: 'Jolpica', fastestLap: fastestOf(race, session.kind) };
  }

  function jolpicaFor(season, weekend, session, ttl) {
    if (session.kind === 'race')   return jolpica.raceResults(season, weekend.round, ttl);
    if (session.kind === 'sprint') return jolpica.sprintResults(season, weekend.round, ttl);
    if (session.kind === 'quali')  return jolpica.qualifyingResults(season, weekend.round, ttl);
    return Promise.resolve(null);
  }

  const resultsOf = (race, kind) =>
    (kind === 'quali' ? race.QualifyingResults : kind === 'sprint' ? race.SprintResults : race.Results) || [];

  /** Aggiunge alle righe di OpenF1 griglia, giro più veloce e tempi Q1-Q3 di Jolpica (stesso numero di gara) */
  function mergeJolpica(rows, race, kind) {
    const byNum = {};
    resultsOf(race, kind).forEach(r => { byNum[r.number] = r; });
    return rows.map(row => {
      const j = byNum[row.num];
      return j ? { ...row, ...extrasJolpica(j, kind) } : row;
    });
  }

  /** Griglia, giro più veloce (gara e sprint) e tempi Q1-Q3 (qualifiche) di una riga Jolpica */
  function extrasJolpica(r, kind) {
    if (kind === 'quali') return { q: [r.Q1, r.Q2, r.Q3].filter(Boolean) };
    const grid = Number(r.grid);
    return {
      ...(grid > 0 ? { grid } : {}),
      ...(r.FastestLap?.rank === '1' ? { fastest: true } : {}),
    };
  }

  /** Giro più veloce della gara (o della sprint): { name, time, lap } */
  function fastestOf(race, kind) {
    if (kind !== 'race' && kind !== 'sprint') return null;
    const r = resultsOf(race, kind).find(x => x.FastestLap?.rank === '1');
    return r ? { name: r.Driver.familyName, time: r.FastestLap.Time?.time, lap: Number(r.FastestLap.lap) || null } : null;
  }

  /* --- Conversione dati OpenF1 -> righe di classifica --- */
  function fromOpenF1(results, drivers, kind) {
    const byNumber = {};
    drivers.forEach(d => { byNumber[d.driver_number] = d; });
    const isQuali = kind === 'quali' || kind === 'sprintQuali';

    return results
      .slice()
      .sort((a, b) => (a.position ?? 99) - (b.position ?? 99))
      .map(r => {
        const d = byNumber[r.driver_number] || {};
        let value = '', out = false;

        if (r.dsq)      { value = 'Squalificato'; out = true; }
        else if (r.dns) { value = 'Non partito';  out = true; }
        else if (r.dnf) { value = 'Ritirato';     out = true; }
        else if (isQuali) {
          // duration è [Q1, Q2, Q3]: mostro il miglior turno raggiunto
          const times = Array.isArray(r.duration) ? r.duration : [r.duration];
          value = U.lapTime([...times].reverse().find(t => t != null));
        } else if (r.position === 1) {
          value = kind === 'practice' ? U.lapTime(r.duration) : U.totalTime(r.duration);
        } else {
          const gap = Array.isArray(r.gap_to_leader) ? r.gap_to_leader.at(-1) : r.gap_to_leader;
          value = formatGap(gap);
        }

        // Distacco numerico dal primo (per "da chi precede"): OpenF1 lo dà in secondi o come "+1 LAP"
        const g = Array.isArray(r.gap_to_leader) ? r.gap_to_leader.at(-1) : r.gap_to_leader;
        const lapsM = typeof g === 'string' && /(\d+)\s*LAP/i.exec(g);
        const timing = out ? { laps: Number(r.number_of_laps) || 0 }
          : r.position === 1 ? { gapMs: 0, lapsBehind: 0 }
          : typeof g === 'number' ? { gapMs: Math.round(g * 1000), lapsBehind: 0 }
          : lapsM ? { gapMs: 0, lapsBehind: Number(lapsM[1]) } : {};
        const q = isQuali && Array.isArray(r.duration) ? { q: r.duration.filter(t => t != null).map(U.lapTime) } : {};

        return {
          pos: r.position ?? '–',
          num: String(r.driver_number),
          name: U.titleCase(d.last_name || d.broadcast_name || ('#' + r.driver_number)),
          team: d.team_name || '',
          color: d.team_colour ? '#' + d.team_colour : null,
          value, out, ...timing, ...q,
        };
      });
  }

  function formatGap(g) {
    if (g == null) return '';
    if (typeof g === 'number') return '+' + g.toFixed(3);
    return String(g).replace(/LAPS/i, 'giri').replace(/LAP/i, 'giro');
  }

  /* --- Conversione dati Jolpica -> righe di classifica --- */
  function fromJolpica(race, kind) {
    const list = kind === 'quali' ? race.QualifyingResults
               : kind === 'sprint' ? race.SprintResults
               : race.Results;

    const leaderMs = Number(list?.[0]?.Time?.millis) || null;
    return (list || []).map(r => {
      let value = '', out = false;
      if (kind === 'quali') value = r.Q3 || r.Q2 || r.Q1 || '';
      else if (r.Time?.time) value = r.Time.time;
      else ({ value, out } = translateStatus(r.status));

      // Distacco numerico dal primo e giri di distacco (gara e sprint)
      let timing = {};
      if (kind !== 'quali') {
        const laps = /^\+(\d+) Laps?$/.exec(r.status || '');
        if (out) timing = { laps: Number(r.laps) || 0 };
        else if (r.position === '1') timing = { gapMs: 0, lapsBehind: 0 };
        else if (r.Time?.millis && leaderMs) timing = { gapMs: Number(r.Time.millis) - leaderMs, lapsBehind: 0 };
        else if (laps) timing = { gapMs: 0, lapsBehind: Number(laps[1]) };
      }

      return {
        pos: r.position,
        num: String(r.number),
        name: r.Driver.familyName,
        team: r.Constructor?.name || '',
        color: TEAM_COLORS[r.Constructor?.constructorId] || null,
        value, out, ...timing, ...extrasJolpica(r, kind),
      };
    });
  }

  function translateStatus(st) {
    if (!st || st === 'Finished') return { value: '', out: false };
    const laps = st.match(/^\+(\d+) Laps?$/);
    if (laps) return { value: `+${laps[1]} ${laps[1] === '1' ? 'giro' : 'giri'}`, out: false };
    if (st === 'Lapped') return { value: 'Doppiato', out: false };
    if (/not start/i.test(st)) return { value: 'Non partito', out: true };
    if (/disqualified/i.test(st)) return { value: 'Squalificato', out: true };
    return { value: 'Ritirato', out: true };
  }

  /* ---------------- Classifica mondiale ---------------- */

  async function getStandings(season) {
    const ttl = 30 * MIN;
    const [{ round, list: drivers }, teams] = await Promise.all([
      jolpica.driverStandings(season, ttl),
      jolpica.constructorStandings(season, ttl),
    ]);

    // Quali sessioni sono già dentro la classifica (serve a capire se il titolo è già deciso).
    // Jolpica indica il round della classifica, ma può già essere quello del weekend in corso
    // prima della gara: i round precedenti sì; nel round stesso gara e sprint solo se hanno i risultati.
    const has = r => !!r && ((r.Results?.length || 0) + (r.SprintResults?.length || 0)) > 0;
    const [raceIn, sprintIn] = round ? await Promise.all([
      jolpica.raceResults(season, round, 10 * MIN).then(has, () => false),
      jolpica.sprintResults(season, round, 10 * MIN).then(has, () => false),
    ]) : [false, false];
    const includes = (weekend, session) =>
      weekend.round < round ||
      (weekend.round === round && (session.kind === 'race' ? raceIn : session.kind === 'sprint' ? sprintIn : true));

    // Andamento del Mondiale piloti: punti gara per gara (non indispensabile: se manca, niente grafico)
    const cal = await getCalendar().catch(() => null);
    let progressError = false;
    const progress = await f1Progress(season, cal).catch(err => { console.warn('[F1] andamento non disponibile', err); progressError = true; return null; });

    return {
      season,
      includes,
      progress,
      progressError,
      tables: [
        {
          id: 'drivers', label: 'Piloti',
          rows: drivers.map(d => {
            const c = d.Constructors?.[d.Constructors.length - 1];
            return {
              pos: d.position ?? d.positionText,
              name: `${d.Driver.givenName} ${d.Driver.familyName}`,
              team: c?.name || '',
              color: TEAM_COLORS[c?.constructorId] || null,
              points: Number(d.points),
            };
          }),
        },
        {
          id: 'constructors', label: 'Costruttori',
          rows: teams.map(t => ({
            pos: t.position ?? t.positionText,
            name: t.Constructor.name,
            team: '',
            color: TEAM_COLORS[t.Constructor.constructorId] || null,
            points: Number(t.points),
          })),
        },
      ],
      source: 'Jolpica',
    };
  }

  /** Punti progressivi e risultati gara per gara (js/core/progress.js), dai risultati di Jolpica */
  async function f1Progress(season, cal) {
    if (!cal || cal.season !== String(season)) return null;
    const [races, sprints] = await Promise.all([
      jolpica.seasonResults(season, 'results', H),
      jolpica.seasonResults(season, 'sprint', H),
    ]);
    const toRow = r => ({
      pos: Number(r.position),
      name: `${r.Driver.givenName} ${r.Driver.familyName}`,
      team: r.Constructor?.name || '',
      color: TEAM_COLORS[r.Constructor?.constructorId] || null,
      points: Number(r.points) || 0,
      out: !/^\d+$/.test(r.positionText || ''),       // R, D, W, N...: ritirato, squalificato, non partito
    });
    const raceBy = new Map(races.map(r => [Number(r.round), r.Results]));
    const sprintBy = new Map(sprints.map(r => [Number(r.round), r.SprintResults]));
    const rounds = cal.weekends.map(w => ({
      round: w.round, id: w.id, name: w.name,
      sessions: w.sessions.filter(s => s.kind === 'race' || s.kind === 'sprint').map(s => {
        const list = (s.kind === 'race' ? raceBy : sprintBy).get(w.round);
        return { label: s.label, kind: s.kind, rows: list ? list.map(toRow) : undefined };
      }),
    }));
    const progress = Paddock.progress.build(rounds);
    // Costruttori: somma dei punti dei due piloti, come nella classifica
    progress.groups = { constructors: Paddock.progress.totals(rounds, row => row.team || null, 'sum') };
    return progress;
  }

  /* ---------------- Registrazione ---------------- */
  Paddock.series.f1 = {
    id: 'f1',
    name: 'F1',
    fullName: 'Formula 1',
    source: 'Jolpica',
    // Giallo con testo scuro sopra: il bianco sul giallo non si legge
    theme: { accent: '#f5c400', onAccent: '#1a1400', textDark: '#fcd34d', textLight: '#7a5c00', badge: 'solid' },
    getCalendar,
    getResults,
    getStandings,
  };
})();
