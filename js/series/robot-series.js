/* ==========================================================
   "Stampo" per i campionati i cui dati arrivano dal robot
   (MotoGP, Moto2, Moto3, Superbike e in futuro altri).
   I file del robot sono già nel formato dell'app: qui si
   trasformano solo le date da testo a Date e i codici paese
   in nome italiano + bandiera.
   ========================================================== */

(function () {
  const { MIN, DAY } = Paddock.config;
  const U = Paddock.utils;
  const data = Paddock.api.paddockData;

  /**
   * @param {object} info  { id, name, fullName, theme, advance? }
   * @returns un campionato che rispetta il contratto di registry.js
   */
  Paddock.makeRobotSeries = function (info) {
    async function getCalendar() {
      const cal = await data.calendar(info.id, 10 * MIN);
      const n = cal.next;
      const nc = n?.first && U.countryByCode(n.first.country);
      return {
        season: cal.season,
        updatedAt: cal.updatedAt ? new Date(cal.updatedAt) : null,
        fetchedAt: Paddock.cache.fetchedAt(cal),
        // Stagione successiva, se il calendario è già uscito
        next: n ? {
          season: n.season,
          rounds: n.rounds,
          start: U.localDay(n.first?.dateStart) || new Date(n.start),
          weekendName: n.first?.name || '',
          country: nc?.name || '',
          flag: nc?.flag || '',
        } : null,
        weekends: cal.weekends.map(w => {
          const c = U.countryByCode(w.country);
          return {
            id: w.id,
            round: w.round,
            name: w.name,
            country: c.name,
            flag: c.flag,
            city: w.city,
            circuit: w.circuit,
            dateStart: w.dateStart || null,
            dateEnd: w.dateEnd || null,
            winners: w.winners || [],
            sessions: w.sessions.map(s => ({
              id: s.id,
              label: s.label,
              kind: s.kind,
              start: new Date(s.start),
              end: new Date(s.end),
              tbc: false,
            })),
          };
        }),
      };
    }

    async function getResults(season, weekend, session) {
      // Anche le classifiche vecchie possono cambiare (colori, correzioni del robot):
      // dopo 10 minuti si richiede il file; se non è cambiato il sito risponde subito senza riscaricarlo
      const settled = Date.now() - session.end.getTime() > DAY;
      const file = await data.weekend(info.id, weekend.id, settled ? 10 * MIN : 2 * MIN);
      const entry = file?.sessions?.[session.id];
      return { rows: entry?.rows || [], source: entry?.source || null, fastestLap: entry?.fastestLap || null, lapRecord: entry?.lapRecord || null };
    }

    async function getStandings() {
      const st = await data.standings(info.id, 10 * MIN);
      // Andamento gara per gara (data/<campionato>/progress.json): se manca, niente grafico
      const progress = await data.progress(info.id, 10 * MIN).catch(() => null);

      // Quali gare sono già dentro la classifica (per titolo deciso e "in corsa per il titolo"):
      // - l'elenco esatto del robot, se i punti sommati gara per gara coincidono con la classifica;
      // - altrimenti, per prudenza, quelle finite almeno 3 ore prima che il robot la riscaricasse.
      let includes = null;
      if (Array.isArray(progress?.includes) && progress.season === st.season) {
        const set = new Set(progress.includes);
        includes = (weekend, session) => set.has(`${weekend.id}:${session.id}`);
      } else {
        const status = await data.status(5 * MIN).catch(() => null);
        const at = status?.series?.[info.id]?.standingsAt;
        const cut = at ? new Date(at).getTime() - 3 * 3600e3 : null;
        if (cut) includes = (weekend, session) => session.end.getTime() < cut;
      }
      return { season: st.season || null, tables: st.tables || [], source: st.source || null, updatedAt: st.updatedAt ? new Date(st.updatedAt) : null, includes, progress };
    }

    return { ...info, getCalendar, getResults, getStandings };
  };
})();
