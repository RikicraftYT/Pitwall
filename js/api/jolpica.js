/* ==========================================================
   Client API Jolpica (successore di Ergast)
   https://github.com/jolpica/jolpica-f1
   Gratuita, senza chiave. Limiti: 4 richieste/secondo, 500/ora.
   Fornisce: calendario con orari di tutte le sessioni,
   risultati di qualifiche, sprint e gara.
   NON fornisce: classifiche delle prove libere (-> OpenF1).
   ========================================================== */

(function () {
  const BASE = Paddock.config.endpoints.jolpica;
  // Jolpica accetta al massimo 4 richieste al secondo: in fila, una ogni 300 ms
  const getJSON = (url, ttl) => Paddock.cache.getJSON(url, ttl, { lane: 'jolpica', gap: 300 });

  Paddock.api.jolpica = {
    /** Calendario della stagione in corso */
    async calendar(ttl) {
      return raceTable(await getJSON(`${BASE}/current.json?limit=100`, ttl));
    },

    /** Calendario di un anno preciso (vuoto se non è ancora pubblicato) */
    async season(year, ttl) {
      return raceTable(await getJSON(`${BASE}/${year}.json?limit=100`, ttl));
    },

    /** Risultati della gara */
    async raceResults(season, round, ttl) {
      return firstRace(await getJSON(`${BASE}/${season}/${round}/results.json?limit=100`, ttl));
    },

    /** Vincitori delle gare già corse: { round: "Nome Cognome" } (una sola richiesta) */
    async winners(season, ttl) {
      const data = await getJSON(`${BASE}/${season}/results/1.json?limit=100`, ttl);
      const out = {};
      (data.MRData.RaceTable.Races || []).forEach(r => {
        const d = r.Results?.[0]?.Driver;
        if (d) out[r.round] = `${d.givenName} ${d.familyName}`;
      });
      return out;
    },

    /**
     * Tutti i risultati di gare (kind 'results') o sprint ('sprint') di una stagione,
     * a pagine da 100 righe: [{ round, raceName, Results | SprintResults }]
     */
    async seasonResults(season, kind, ttl) {
      const byRound = new Map();
      for (let offset = 0, total = 1; offset < total; offset += 100) {
        const data = await getJSON(`${BASE}/${season}/${kind}.json?limit=100&offset=${offset}`, ttl);
        total = Number(data.MRData.total) || 0;
        for (const race of data.MRData.RaceTable.Races || []) {
          const key = kind === 'sprint' ? 'SprintResults' : 'Results';
          // Una gara può essere spezzata tra due pagine: si uniscono le righe
          const prev = byRound.get(race.round);
          if (prev) prev[key].push(...(race[key] || []));
          else byRound.set(race.round, { ...race, [key]: [...(race[key] || [])] });
        }
        if (offset > 2000) break;     // per sicurezza
      }
      return [...byRound.values()];
    },

    /** Risultati della sprint */
    async sprintResults(season, round, ttl) {
      return firstRace(await getJSON(`${BASE}/${season}/${round}/sprint.json?limit=100`, ttl));
    },

    /** Risultati delle qualifiche (Q1, Q2, Q3) */
    async qualifyingResults(season, round, ttl) {
      return firstRace(await getJSON(`${BASE}/${season}/${round}/qualifying.json?limit=100`, ttl));
    },

    /**
     * Classifica piloti, con il round fino a cui arriva: { round, list }.
     * Attenzione: in un weekend con la sprint il round è già quello del weekend
     * anche se la gara non è ancora entrata in classifica.
     */
    async driverStandings(season, ttl) {
      const data = await getJSON(`${BASE}/${season}/driverstandings.json?limit=100`, ttl);
      const sl = data.MRData.StandingsTable.StandingsLists[0];
      return { round: sl ? Number(sl.round) : 0, list: sl?.DriverStandings || [] };
    },

    /** Classifica costruttori (pronta per una futura schermata) */
    async constructorStandings(season, ttl) {
      const data = await getJSON(`${BASE}/${season}/constructorstandings.json?limit=100`, ttl);
      return data.MRData.StandingsTable.StandingsLists[0]?.ConstructorStandings || [];
    },
  };

  function raceTable(data) {
    const table = data.MRData.RaceTable;
    return { season: table.season, races: table.Races || [], fetchedAt: Paddock.cache.fetchedAt(data) };
  }

  function firstRace(data) {
    return data?.MRData?.RaceTable?.Races?.[0] || null;
  }
})();
