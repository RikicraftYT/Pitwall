/* ==========================================================
   Titoli mondiali già decisi ("campione matematico").
   Il primo di una classifica è campione quando il vantaggio sul secondo
   è più grande dei punti ancora in palio nelle gare e sprint rimaste.
   Funzioni pure: le provano i test in scripts/tests/titles.test.mjs.
   ========================================================== */

(function () {
  // Punti massimi che si possono ancora prendere in una gara e in una sprint, per classifica.
  // Squadre MotoGP: due piloti (25+20, 12+9). Costruttori F1: due piloti (25+18, 8+7).
  // Costruttori MotoGP e case SBK: conta solo il pilota meglio piazzato.
  const RIDERS = { race: 25, sprint: 12 };
  const MOTO = { riders: RIDERS, teams: { race: 45, sprint: 21 }, constructors: RIDERS };
  const MAX_POINTS = {
    f1: { drivers: { race: 25, sprint: 8 }, constructors: { race: 43, sprint: 15 } },
    motogp: MOTO, moto2: MOTO, moto3: MOTO,
    sbk: { riders: RIDERS, makers: RIDERS },     // Superpole Race = sprint (12 punti)
  };

  Paddock.titles = {
    MAX_POINTS,

    /**
     * Classifiche in cui il primo è già campione.
     * Prudente: se non si sa con certezza quali gare sono già in classifica
     * (st.includes(weekend, session)), nessuna corona.
     * @param id  campionato (f1, motogp, ...)
     * @param st  classifica: { season, tables: [{ id, rows: [{ pos, points }] }], includes }
     * @param d   calendario: { season, weekends: [{ sessions: [{ kind }] }] }
     * @returns { [tableId]: true }
     */
    champions(id, st, d) {
      const max = MAX_POINTS[id];
      if (!max || !st?.includes || !d || String(st.season) !== String(d.season)) return {};
      let races = 0, sprints = 0;
      d.weekends.forEach(w => w.sessions.forEach(s => {
        if (s.kind === 'race' && !st.includes(w, s)) races++;
        if (s.kind === 'sprint' && !st.includes(w, s)) sprints++;
      }));
      const out = {};
      st.tables.forEach(t => {
        const p = max[t.id];
        const [a, b] = t.rows;
        if (!p || !a || String(a.pos) !== '1') return;
        const lead = (Number(a.points) || 0) - (Number(b?.points) || 0);
        if (lead > races * p.race + sprints * (p.sprint || 0)) out[t.id] = true;
      });
      return out;
    },
  };
})();
