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

  /** Gare e sprint non ancora in classifica, o null se non si sa con certezza */
  function remaining(st, d) {
    if (!st?.includes || !d || String(st.season) !== String(d.season)) return null;
    let races = 0, sprints = 0;
    d.weekends.forEach(w => w.sessions.forEach(s => {
      if (s.kind === 'race' && !st.includes(w, s)) races++;
      if (s.kind === 'sprint' && !st.includes(w, s)) sprints++;
    }));
    return { races, sprints };
  }

  Paddock.titles = {
    MAX_POINTS,

    /**
     * Chi può ancora vincere il titolo, per ogni classifica non ancora decisa:
     * chi ha un distacco dal primo non più grande dei punti ancora in palio.
     * @returns { [tableId]: { races, sprints, points, list: [{ name, behind }] } }
     */
    contenders(id, st, d) {
      const max = MAX_POINTS[id];
      const left = max && remaining(st, d);
      if (!left || (!left.races && !left.sprints)) return {};
      const out = {};
      st.tables.forEach(t => {
        const p = max[t.id];
        const [a] = t.rows;
        if (!p || !a || String(a.pos) !== '1') return;
        const points = left.races * p.race + left.sprints * (p.sprint || 0);
        const lead = Number(a.points) || 0;
        const list = t.rows.slice(1)
          .map(r => ({ name: r.name, behind: Math.round((lead - (Number(r.points) || 0)) * 10) / 10 }))
          .filter(r => r.behind <= points);
        if (list.length) out[t.id] = { ...left, points, list };   // nessuno può raggiungerlo = già campione
      });
      return out;
    },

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
      const left = max && remaining(st, d);
      if (!left) return {};
      const { races, sprints } = left;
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
