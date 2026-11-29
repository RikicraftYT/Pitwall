/* ==========================================================
   Scaricamento dati con cache locale.
   - Ogni risposta viene salvata nel telefono con l'ora di salvataggio.
   - Se è ancora "fresca" (entro ttl) non si rifà la richiesta:
     l'app è più veloce e si rispettano i limiti dei servizi gratuiti.
   - Se la rete non risponde, si usa l'ultima copia salvata.
   - Le copie più vecchie di MAX_AGE si cancellano all'avvio; se la
     memoria del browser (circa 5 MB) è piena, si cancellano le più
     vecchie finché il salvataggio riesce.
   ========================================================== */

(function () {
  const PREFIX = 'paddock:c:';
  const { DAY } = Paddock.config;

  // Oltre il ttl più lungo (30 giorni): una copia così vecchia non serve più nemmeno offline
  const MAX_AGE = 45 * DAY;

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    /** true se salvato; false se la memoria è piena o non disponibile (navigazione privata) */
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    remove(k) { try { localStorage.removeItem(k); } catch (e) {} },
    keys() { try { return Object.keys(localStorage); } catch (e) { return []; } },
  };

  /** Copie salvate, dalla più vecchia alla più recente: [{ k, t }] */
  function cachedEntries() {
    return store.keys()
      .filter(k => k.startsWith(PREFIX))
      .map(k => ({ k, t: store.get(k)?.t || 0 }))
      .sort((a, b) => a.t - b.t);
  }

  /** Salva una copia; se la memoria è piena cancella le più vecchie (un quarto alla volta) e riprova */
  function save(key, value) {
    for (let i = 0; i < 4; i++) {
      if (store.set(key, value)) return;
      const old = cachedEntries().filter(e => e.k !== key);
      if (!old.length) return;
      old.slice(0, Math.max(1, Math.ceil(old.length / 4))).forEach(e => store.remove(e.k));
    }
  }

  /** All'avvio: via le copie scadute da tempo (le preferenze non si toccano) */
  function prune() {
    const now = Date.now();
    cachedEntries().forEach(e => { if (now - e.t > MAX_AGE) store.remove(e.k); });
  }
  prune();

  // Servizi con un limite di richieste al secondo (Jolpica: 4): le richieste si mettono in fila,
  // una ogni `gap` millisecondi; se il servizio rifiuta per troppe richieste (429) si riprova una volta
  const lanes = {};
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function waitTurn(lane, gap) {
    const now = Date.now();
    const at = Math.max(now, lanes[lane] || 0);
    lanes[lane] = at + gap;
    if (at > now) await sleep(at - now);
  }
  async function fetchPolite(url, opts = {}) {
    const { lane, gap = 300, ...fetchOptions } = opts;
    for (let attempt = 0; ; attempt++) {
      if (lane) await waitTurn(lane, gap);
      const res = await fetch(url, fetchOptions);
      if (res.status !== 429 || attempt >= 2) return res;
      await sleep(1500 * (attempt + 1));
    }
  }

  // Ora in cui è stato scaricato ogni dato restituito (per "scaricati alle ...")
  const times = new WeakMap();
  const stamp = (data, t) => { if (data && typeof data === 'object') times.set(data, t); return data; };

  Paddock.cache = {
    store,

    /** Quando è stato scaricato un dato restituito da getJSON (Date), o null */
    fetchedAt(data) {
      const t = data && typeof data === 'object' ? times.get(data) : null;
      return t ? new Date(t) : null;
    },

    /**
     * Scarica un JSON usando la cache.
     * @param {string} url
     * @param {number} ttl  validità della copia salvata, in ms
     * @param {object} [fetchOptions]  opzioni passate a fetch (es. { cache: 'no-cache' });
     *                                 lane/gap: richieste in fila per i servizi con un limite al secondo
     */
    async getJSON(url, ttl, fetchOptions) {
      const key = PREFIX + url;
      const cached = store.get(key);
      if (cached && Date.now() - cached.t < ttl) return stamp(cached.d, cached.t);

      try {
        const res = await fetchPolite(url, fetchOptions);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        const isEmpty = Array.isArray(data) && data.length === 0;
        if (!isEmpty) save(key, { t: Date.now(), d: data });
        return stamp(data, Date.now());
      } catch (err) {
        if (cached) return stamp(cached.d, cached.t);   // offline: meglio un dato vecchio che niente
        throw err;
      }
    },

    /**
     * Svuota le copie recenti (ultimi 2 giorni) per forzare l'aggiornamento.
     * Le classifiche vecchie restano: non cambiano più.
     */
    clearRecent() {
      store.keys()
        .filter(k => k.startsWith(PREFIX))
        .forEach(k => {
          const c = store.get(k);
          if (!c || Date.now() - c.t < 2 * DAY) store.remove(k);
        });
    },
  };
})();
