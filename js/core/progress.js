/* ==========================================================
   Andamento del Mondiale piloti: punti progressivi e risultati
   gara per gara di ogni pilota, più vittorie e podi.
   Un solo codice per due usi: l'app lo usa per la F1 (dati Jolpica),
   il robot per MotoGP e SBK (scripts/lib/progress.mjs lo carica da qui).
   ========================================================== */

(function () {
  // Superbike: il servizio non dà i punti, si usano quelli del regolamento
  const SBK_POINTS = {
    race: [25, 20, 16, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
    sprint: [12, 9, 7, 6, 5, 4, 3, 2, 1],
  };

  /** Punti di una riga: quelli ufficiali se ci sono, altrimenti dalla tabella SBK */
  function pointsOf(row, kind, useTable) {
    if (!useTable) return Number(row.points) || 0;
    if (row.out) return 0;
    const p = Number(row.pos);
    return Number.isInteger(p) && p > 0 ? (SBK_POINTS[kind]?.[p - 1] || 0) : 0;
  }

  /**
   * @param rounds [{ round, id, name, sessions: [{ label, kind, rows }] }]  solo gare e sprint,
   *               nell'ordine del calendario; rows assente = non ancora corsa
   * @param useTable true per la Superbike (punti dalla tabella del regolamento)
   * @returns { rounds: [{ round, id, name }], riders: [{ name, team, color, points, cum, res, wins, podiums }] }
   *   cum[i] = punti dopo il round i; res[i] = [{ l: etichetta, p: posizione | 'R' (ritirato) | null }]
   */
  function buildProgress(rounds, useTable = false) {
    const done = rounds.filter(r => r.sessions.some(s => s.rows?.length));
    const riders = new Map();
    const get = row => {
      if (!riders.has(row.name)) riders.set(row.name, { name: row.name, team: row.team || '', color: row.color || null, total: 0, cum: [], res: [], wins: 0, podiums: 0 });
      const r = riders.get(row.name);
      if (row.team) r.team = row.team;          // la squadra più recente
      if (row.color) r.color = row.color;
      return r;
    };

    done.forEach((round, i) => {
      round.sessions.forEach((s, k) => {
        for (const row of s.rows || []) {
          if (!row.name) continue;
          const r = get(row);
          r.total += pointsOf(row, s.kind, useTable);
          // I round passati in cui il pilota non c'era restano vuoti
          while (r.res.length <= i) r.res.push(round.sessions.map(x => ({ l: x.label, p: null })));
          const pos = Number(row.pos);
          r.res[i][k].p = row.out ? 'R' : Number.isInteger(pos) ? pos : null;
          if (s.kind === 'race' && !row.out && pos === 1) r.wins++;
          if (s.kind === 'race' && !row.out && pos >= 1 && pos <= 3) r.podiums++;
        }
      });
      // Punti progressivi dopo questo round, per tutti i piloti visti finora
      for (const r of riders.values()) {
        while (r.res.length <= i) r.res.push(round.sessions.map(x => ({ l: x.label, p: null })));
        r.cum[i] = Math.round(r.total * 10) / 10;
      }
    });

    // Chi è arrivato a metà stagione: zero punti nei round prima del suo arrivo
    for (const r of riders.values()) for (let i = 0; i < done.length; i++) if (r.cum[i] == null) r.cum[i] = 0;

    return {
      rounds: done.map(r => ({ round: r.round, id: r.id, name: r.name })),
      riders: [...riders.values()]
        .map(({ total, ...r }) => ({ ...r, points: Math.round(total * 10) / 10 }))
        .sort((a, b) => b.points - a.points),
    };
  }

  /**
   * Andamento di squadre o costruttori: punti progressivi round per round.
   * @param keyOf riga -> nome della squadra o del costruttore (come nella classifica del Mondiale)
   * @param mode  'sum': somma dei punti di tutti i suoi piloti (squadre MotoGP, costruttori F1);
   *              'best': solo il pilota meglio piazzato in ogni gara (costruttori MotoGP)
   * @returns [{ name, color, points, cum }] dal primo all'ultimo
   */
  function buildTotals(rounds, keyOf, mode = 'sum', useTable = false) {
    const done = rounds.filter(r => r.sessions.some(s => s.rows?.length));
    const all = new Map();
    done.forEach((round, i) => {
      round.sessions.forEach(s => {
        const best = new Map();
        for (const row of s.rows || []) {
          const k = keyOf(row);
          if (!k) continue;
          if (!all.has(k)) all.set(k, { name: k, color: row.color || null, total: 0, cum: [] });
          const pts = pointsOf(row, s.kind, useTable);
          if (mode === 'best') best.set(k, Math.max(best.get(k) || 0, pts));
          else all.get(k).total += pts;
        }
        for (const [k, pts] of best) all.get(k).total += pts;
      });
      for (const g of all.values()) g.cum[i] = Math.round(g.total * 10) / 10;
    });
    for (const g of all.values()) for (let i = 0; i < done.length; i++) if (g.cum[i] == null) g.cum[i] = 0;
    return [...all.values()]
      .map(({ total, ...g }) => ({ ...g, points: Math.round(total * 10) / 10 }))
      .sort((a, b) => b.points - a.points);
  }

  Paddock.progress = { build: buildProgress, totals: buildTotals, pointsOf };
})();
