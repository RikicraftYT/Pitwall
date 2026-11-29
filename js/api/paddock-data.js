/* ==========================================================
   Client dei dati preparati dal robot (cartella data/)
   Il robot (scripts/update-data.mjs) gira su GitHub Actions ogni
   15 minuti e salva qui calendario e classifiche di MotoGP e SBK.
   L'app li legge come normali file del proprio sito: niente
   problemi di permessi tra siti diversi (CORS).
   ========================================================== */

(function () {
  const { getJSON } = Paddock.cache;
  const base = () => Paddock.config.dataBase || '';

  // no-cache: chiede sempre al sito se il file è cambiato,
  // invece di fidarsi della copia del browser
  const opts = { cache: 'no-cache' };

  /** data/<key>.json */
  function load(key, ttl) {
    return getJSON(`${base()}data/${key}.json`, ttl, opts);
  }

  Paddock.api.paddockData = {
    /** data/<campionato>/calendar.json */
    async calendar(seriesId, ttl) {
      return load(`${seriesId}/calendar`, ttl);
    },

    /** data/<campionato>/progress.json (andamento del Mondiale gara per gara) */
    async progress(seriesId, ttl) {
      return load(`${seriesId}/progress`, ttl);
    },

    /** data/<campionato>/standings.json (classifica mondiale) */
    async standings(seriesId, ttl) {
      return load(`${seriesId}/standings`, ttl);
    },

    /** data/circuits.json: sagome, dati tecnici e descrizioni dei circuiti (scripts/build-circuits.mjs) */
    async circuits(ttl) {
      return load('circuits', ttl);
    },

    /** data/status.json: quando ha girato il robot e se ogni campionato è a posto */
    async status(ttl) {
      return load('status', ttl);
    },

    /** data/<campionato>/<weekend>.json, oppure null se non esiste ancora */
    async weekend(seriesId, weekendId, ttl) {
      try {
        return await load(`${seriesId}/${weekendId}`, ttl);
      } catch (e) {
        return null;    // nessuna sessione ancora conclusa: il file non c'è
      }
    },
  };
})();
