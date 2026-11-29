/* ==========================================================
   Quale stagione mostrare.
   La stagione nuova prende il posto della vecchia 14 giorni prima del primo
   weekend. Fino ad allora l'app mostra la stagione appena finita (con il
   campione e la classifica finale) e, se il calendario è già uscito, quando
   riparte quella nuova. A gennaio, prima che esca il calendario nuovo, resta
   quella dell'anno prima.
   Separato dal robot per poterlo provare nei test (scripts/tests/).
   ========================================================== */

export const SWITCH_BEFORE_MS = 14 * 24 * 3600e3;

/** Inizio del primo weekend: la prima sessione, o il giorno di inizio se gli orari non ci sono ancora */
export function seasonStart(cal) {
  const times = cal.weekends.map(w => w.sessions[0]?.start || (w.dateStart && `${w.dateStart}T00:00:00Z`)).filter(Boolean);
  return times.length ? times.sort()[0] : null;
}

/** Calendario leggero di un anno, o null se non c'è (non ancora pubblicato o errore) */
async function lightCalendar(def, year, fetchJSON) {
  try {
    const cal = await def.calendar({ year, fetchJSON, light: true });
    return cal.weekends.length ? cal : null;
  } catch {
    return null;
  }
}

/**
 * @param def        la fonte del campionato (def.calendar({ year, fetchJSON, light }))
 * @param fetchJSON  per scaricare
 * @param forcedYear anno scelto a mano (variabile YEAR), o null
 * @param now        ora attuale in ms (nei test si sposta)
 * @returns { year, calendar, next }  next = riassunto della stagione successiva, o null
 */
export async function chooseSeason(def, { fetchJSON, forcedYear = null, now = Date.now() }) {
  let year = forcedYear;
  if (!year) {
    const y = new Date(now).getUTCFullYear();
    for (const cand of [y + 1, y, y - 1]) {
      const cal = await lightCalendar(def, cand, fetchJSON);
      const start = cal && seasonStart(cal);
      if (start && new Date(start).getTime() - SWITCH_BEFORE_MS <= now) { year = cand; break; }
    }
    if (!year) year = y;
  }
  const calendar = await def.calendar({ year, fetchJSON });
  const nextCal = await lightCalendar(def, year + 1, fetchJSON);
  const first = nextCal?.weekends[0];
  const next = first ? {
    season: String(year + 1),
    rounds: nextCal.weekends.length,
    start: seasonStart(nextCal),
    first: { name: first.name, country: first.country, dateStart: first.dateStart, dateEnd: first.dateEnd },
  } : null;
  return { year, calendar, next };
}
