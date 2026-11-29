/* ==========================================================
   Avvio dell'app: stato, navigazione e collegamento tra
   campionati (js/series) e schermate (js/ui/views.js).

   Sezioni:  Prossimi (sessioni dei prossimi 7 giorni, tutti i campionati)
             Gare (calendario del weekend + classifiche di sessione)
             Mondiale (classifica piloti / costruttori o squadre)
   Layout:   telefono = una schermata alla volta, sezioni nella barra in basso
             computer (≥ 960 px) = sessioni a sinistra, classifica a destra
   ========================================================== */

(function () {
  const { MIN, H, DAY } = Paddock.config;
  const U = Paddock.utils;
  const V = Paddock.ui.views;
  const store = Paddock.cache.store;

  const $app = document.getElementById('app');
  const $topbar = document.getElementById('topbar');
  const $tabs = document.getElementById('tabs');
  const $views = document.getElementById('views');
  const $seriesBar = document.getElementById('series-bar');
  const $classes = document.getElementById('classes');
  const $refresh = document.getElementById('refresh');
  const $status = document.getElementById('status');
  const $dialog = document.getElementById('settings');
  const $season = document.getElementById('season');

  const wideMQ = window.matchMedia('(min-width: 960px)');
  const isWide = () => wideMQ.matches;

  const icon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const VIEWS = [
    { id: 'upcoming', label: 'Prossimi', icon: icon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>') },
    { id: 'races', label: 'Gare', icon: icon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>') },
    { id: 'standings', label: 'Mondiale', icon: icon('<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4"/>') },
  ];
  const RETRY = { label: 'Riprova', attr: 'data-retry' };
  const DEFAULT_FILTER = { practice: true, quali: true, sprint: true, race: true };

  // Campionati che si possono mostrare in "Prossimi" (scelta nelle Impostazioni, tutti attivi all'inizio)
  const UPCOMING_ALL = ['f1', 'motogp', 'moto2', 'moto3', 'sbk'];
  const upcomingSeries = () => UPCOMING_ALL.filter(id => state.upcoming[id] !== false);

  /* ---------------- Stato (le preferenze restano salvate sul telefono) ---------------- */
  const state = {
    groupId: store.get('paddock:group') || 'f1',
    classBy: store.get('paddock:class') || {},           // classe scelta per gruppo, es. { moto: 'moto2' }
    view: 'upcoming',                                     // dall'indirizzo (#/...): vedi Router più sotto
    filter: { ...DEFAULT_FILTER, ...(store.get('paddock:filter') || {}) },
    upcoming: store.get('paddock:upcoming') || {},       // campionati nascosti in "Prossimi", es. { moto3: false }
    theme: store.get('paddock:theme') || 'auto',
    gapMode: store.get('paddock:gapmode') === 'prev' ? 'prev' : 'first',   // distacco dal primo o da chi precede
    weekendBy: {},          // weekend scelto per gruppo, uguale per tutte le classi (assente = quello attuale)
    sessionIdx: null,       // sessione aperta (null = nessuna scelta esplicita), ricavata da sessionId
    sessionId: null,        // sessione nell'indirizzo, es. "RAC"
    riderName: null,        // pilota aperto (pagina del pilota)
    showAll: {},            // classifiche mondiali aperte per intero, es. { 'motogp:riders': true }
    standingsTab: {},       // tabella mondiale scelta per campionato (telefono)
    data: {},               // calendari caricati, per campionato
    status: null,           // stato del robot (data/status.json), null se non c'è
    circuits: null,         // circuiti (data/circuits.json): Map nome normalizzato -> circuito
    statusAt: 0,            // quando è stato letto
    standings: {},          // classifiche mondiali caricate, per campionato
  };

  const group = () => Paddock.getGroup(state.groupId);
  const seriesId = () => {
    const g = group();
    return g.series.includes(state.classBy[g.id]) ? state.classBy[g.id] : g.series[0];
  };
  const series = () => Paddock.series[seriesId()];
  const current = () => state.data[seriesId()];

  /* ---------------- Weekend scelto (condiviso da MotoGP, Moto2 e Moto3) ---------------- */

  /** Porta il calendario della classe aperta sul weekend scelto per il gruppo */
  function syncWeekend(d) {
    const wanted = state.weekendBy[state.groupId];
    if (!wanted) { d.index = d.currentIndex; return; }
    const i = d.weekends.findIndex(w => w.id === wanted.id);
    if (i === -1 && !wanted.start) { d.index = d.currentIndex; return; }
    // Classe che non corre quel weekend: il più vicino per data
    d.index = i !== -1 ? i : d.weekends.reduce((best, w, j) =>
      Math.abs(firstStart(w) - wanted.start) < Math.abs(firstStart(d.weekends[best]) - wanted.start) ? j : best, 0);
  }

  const firstStart = w => U.weekendStart(w)?.getTime() ?? 0;


  /** Messaggio letto da VoiceOver senza spostare il focus */
  function announce(msg) {
    $status.textContent = '';
    setTimeout(() => { $status.textContent = msg; }, 50);
  }

  /* ---------------- Tema e colori del campionato ---------------- */
  function applyTheme() {
    const root = document.documentElement;
    if (state.theme === 'light' || state.theme === 'dark') root.dataset.theme = state.theme;
    else delete root.dataset.theme;

    // L'interfaccia resta neutra: il colore del campionato serve solo a pochi segni
    // (pallino del logo, bordo della prossima sessione). In "Prossimi" non c'è un campionato solo.
    const t = state.view === 'upcoming' ? null : series().theme;
    const set = (k, v) => (v ? root.style.setProperty(k, v) : root.style.removeProperty(k));
    set('--series', t?.accent);
    set('--series-text-dark', t?.textDark);
    set('--series-text-light', t?.textLight);
  }

  /* ---------------- Barra superiore ---------------- */
  function renderChrome() {
    // Le pagine di dettaglio stanno sotto la loro sezione: circuito in Gare, pilota in Mondiale
    const section = state.view === 'circuit' ? 'races' : state.view === 'rider' ? 'standings' : state.view;
    $views.innerHTML = V.seg(VIEWS, section, 'view');

    // Nascosto in Prossimi (tutti i campionati insieme), nelle pagine di dettaglio
    // e, sul telefono, dentro una classifica di sessione
    $seriesBar.hidden = ['upcoming', 'circuit', 'rider'].includes(state.view) ||
      (!isWide() && state.view === 'races' && state.sessionId !== null);
    $tabs.innerHTML = V.seg(Paddock.groups.map(g => ({ id: g.id, label: g.label, theme: { ...Paddock.series[g.series[0]].theme, badge: 'solid' } })), state.groupId, 'group');
    const g = group();
    $classes.hidden = g.series.length < 2;
    if (g.series.length > 1) {
      $classes.innerHTML = V.seg(g.series.map(id => ({ id, label: Paddock.series[id].name, theme: Paddock.series[id].theme })), seriesId(), 'class');
    }
    applyTheme();
  }

  // Altezza della barra superiore: serve alla colonna della classifica che resta ferma (computer)
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--header-h', $topbar.offsetHeight + 'px');
  }).observe($topbar);

  /* ---------------- Caricamento dati ---------------- */

  /** Il weekend da mostrare: il primo finito da meno di un giorno (anche se gli orari non ci sono ancora) */
  function pickWeekend(weekends) {
    const now = Date.now();
    const i = weekends.findIndex(w => (U.weekendEnd(w)?.getTime() ?? 0) + DAY > now);
    return i === -1 ? weekends.length - 1 : i;
  }

  /** Stagione finita: l'ultimo weekend è concluso */
  const seasonOver = d => {
    const end = U.weekendEnd(d.weekends[d.weekends.length - 1]);
    return !!end && end.getTime() < Date.now();
  };

  async function ensureCalendar(id = seriesId(), force = false) {
    if (state.data[id] && !force) return;
    const { season, weekends, updatedAt, fetchedAt, next } = await Paddock.series[id].getCalendar();
    if (!weekends.length) throw new Error('Calendario vuoto');
    const index = pickWeekend(weekends);
    state.data[id] = { season, weekends, index, currentIndex: index, updatedAt, fetchedAt, next: next || null };
  }

  /** Stato del robot: si rilegge al massimo ogni 5 minuti. Se manca (sito vecchio, offline) pazienza */
  async function ensureStatus(force = false) {
    if (!force && Date.now() - state.statusAt < 5 * MIN) return;
    try { state.status = await Paddock.api.paddockData.status(5 * MIN); } catch (e) { /* niente avvisi */ }
    state.statusAt = Date.now();
  }

  /* ---------------- Circuiti ---------------- */

  const normName = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  /** Circuiti: si leggono una volta (cambiano raramente). Se mancano, niente scheda */
  async function ensureCircuits() {
    if (state.circuits) return;
    try {
      const data = await Paddock.api.paddockData.circuits(DAY);
      const map = new Map();
      (data.circuits || []).forEach(c => c.names.forEach(n => map.set(normName(n), c)));
      state.circuits = map;
    } catch (e) { /* file non ancora creato */ }
  }

  /* ---------------- Meteo (Open-Meteo) ---------------- */

  /**
   * Previsioni per un weekend vicino (entro 7 giorni, non ancora finito), sul circuito.
   * Le schermate hanno già i segnaposto: qui si riempiono quando le previsioni arrivano,
   * senza ridisegnare la pagina. Se qualcosa manca (circuito senza coordinate, rete), niente meteo.
   */
  async function fillWeather(w) {
    const now = Date.now();
    const start = U.weekendStart(w)?.getTime(), end = U.weekendEnd(w)?.getTime();
    if (!start || start - now > 7 * DAY || end < now || !w.sessions.length) return;
    await ensureCircuits();
    const c = circuitOf(w);
    if (!c || !Number.isFinite(c.lat)) return;
    let fc;
    try { fc = await Paddock.api.weather.forecast(c.lat, c.lng); } catch (e) { return; }

    // Giorni del weekend (data locale del circuito) che hanno ancora sessioni da correre
    const dates = [...new Set(w.sessions.filter(s => s.end.getTime() > now).map(s => fc.localDay(s.start.getTime())))];
    const days = dates.map(date => ({ date, w: fc.days.get(date) })).filter(d => d.w);
    const $days = document.querySelector('[data-weather-days]');
    if ($days && days.length) { $days.innerHTML = V.weatherDays(days); $days.hidden = false; }

    document.querySelectorAll('[data-wx]').forEach(el => {
      const h = fc.at(Number(el.dataset.wx));
      if (h) el.innerHTML = V.weatherAt(h);
    });
  }
  // Sul computer la pagina viene scritta subito dopo: si aspetta un attimo
  const fillWeatherLater = w => setTimeout(() => fillWeather(w), 0);

  /** Il circuito di un weekend, dal nome scritto nel calendario */
  const circuitOf = w => state.circuits?.get(normName(w.circuit)) || null;


  /* ---------------- Salute dei dati del robot ---------------- */

  const ROBOT_SERIES = ['motogp', 'moto2', 'moto3', 'sbk'];

  /** Weekend in corso o vicino per un campionato (da un giorno e mezzo prima a un giorno dopo) */
  function busy(id, now = Date.now()) {
    return !!state.data[id]?.weekends.some(w => w.sessions.some(s =>
      now > s.start.getTime() - 36 * H && now < s.end.getTime() + DAY));
  }

  /**
   * Avvisi da mostrare per alcuni campionati: uno per ogni campionato in errore da più di un'ora,
   * e uno solo se il robot non gira da troppo (3 ore durante un weekend di gara, 30 ore altrimenti:
   * il robot salva il suo stato ogni ora nei weekend e ogni 12 ore nel resto del tempo).
   */
  function healthNotices(ids) {
    const st = state.status;
    if (!st?.series) return [];
    const now = Date.now();
    const out = [];
    const robot = ids.filter(id => ROBOT_SERIES.includes(id) && st.series[id]);
    const failing = robot.filter(id => st.series[id].error && now - new Date(st.series[id].failingSince) > H);
    failing.forEach(id => {
      const ok = st.series[id].ok ? ` ${U.fmtWhen(new Date(st.series[id].ok)).replace(/^alle/, 'dalle').replace(/^il/, 'dal')}` : '';
      out.push(`I dati ${Paddock.series[id].fullName} sono fermi${ok}: il sito ufficiale non risponde o ha cambiato formato.`);
    });
    const age = now - new Date(st.run).getTime();
    const late = robot.filter(id => !failing.includes(id) && age > (busy(id, now) ? 3 * H : 30 * H));
    if (late.length) {
      const names = late.map(id => Paddock.series[id].name);
      const list = names.length > 1 ? names.slice(0, -1).join(', ') + ' e ' + names.at(-1) : names[0];
      out.push(`Il robot dei dati non gira da ${U.ago(age)}: orari e classifiche ${list} potrebbero non essere aggiornati.`);
    }
    return out;
  }

  async function ensureStandings(force) {
    const id = seriesId();
    if (state.standings[id] && !force) return;
    const season = current()?.season || 'current';
    const st = await series().getStandings(season);
    state.standings[id] = { ...st, updatedAt: st.updatedAt || new Date() };
  }

  /* ---------------- Sessioni visibili secondo il filtro ---------------- */
  const isVisible = s => state.filter[Paddock.filterGroupOf(s.kind)];

  function visibleSessions(w) {
    const vis = [];
    w.sessions.forEach((s, i) => { if (isVisible(s)) vis.push(i); });
    return vis;
  }

  /** Sul computer, se non hai scelto: l'ultima sessione conclusa, altrimenti la prossima */
  function defaultSession(w, visible) {
    const now = new Date();
    const done = visible.filter(i => w.sessions[i].end <= now);
    if (done.length) return done[done.length - 1];
    return visible.length ? visible[0] : null;
  }

  /* ---------------- Disegno ---------------- */
  function render() {
    renderChrome();
    if (state.view === 'upcoming') renderUpcoming();
    else if (state.view === 'standings') renderStandings();
    else if (state.view === 'circuit') renderCircuit();
    else if (state.view === 'rider') renderRider();
    else renderRaces();
    nextChange = computeNextChange();
  }

  /* ---------------- Orologio: conti alla rovescia e cambi di stato ---------------- */

  /**
   * Il prossimo momento in cui la schermata cambia davvero: una sessione che inizia
   * (diventa "in corso") o finisce (compaiono i risultati), oppure la mezzanotte
   * ("Domani" diventa "Oggi"). Fino ad allora basta aggiornare i numeri dei conti alla rovescia.
   */
  let nextChange = Infinity;
  function computeNextChange() {
    const now = Date.now();
    let sessions = [];
    if (state.view === 'upcoming') {
      upcomingSeries().forEach(id => state.data[id]?.weekends.forEach(w => sessions.push(...w.sessions)));
    } else if (state.view === 'races' && current()) {
      sessions = current().weekends[current().index]?.sessions || [];
    } else {
      return Infinity;
    }
    let next = Infinity;
    sessions.forEach(x => {
      for (const t of [x.start.getTime(), x.end.getTime()]) if (t > now && t < next) next = t;
    });
    if (state.view === 'upcoming') {
      const midnight = new Date(now); midnight.setHours(24, 0, 0, 0);
      next = Math.min(next, midnight.getTime());
    }
    return next;
  }

  /** Ridisegna mantenendo il focus sulla stessa riga (sessione o elemento di "Prossimi") */
  function rerenderKeepingFocus() {
    const el = document.activeElement;
    const sel = el?.dataset?.session != null ? `[data-session="${el.dataset.session}"]`
      : el?.matches?.('a.up-row') ? `a.up-row[href="${el.getAttribute('href')}"]` : null;
    render();
    if (sel) focusEl(sel);
  }

  function tick() {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() >= nextChange) { rerenderKeepingFocus(); return; }
    const now = Date.now();
    document.querySelectorAll('[data-until]').forEach(el => {
      const txt = U.until(Number(el.dataset.until) - now);
      if (el.textContent !== txt) el.textContent = txt;
    });
    document.querySelectorAll('[data-aria-until]').forEach(el => {
      el.setAttribute('aria-label', el.dataset.ariaTpl.replace('{t}', U.until(Number(el.dataset.ariaUntil) - now)));
    });
  }
  setInterval(tick, 15e3);

  /** Inizio di oggi e fine della domenica di questa settimana (ora locale) */
  function thisWeek(now = new Date()) {
    const start = new Date(now); start.setHours(0, 0, 0, 0);
    const end = new Date(start); end.setDate(start.getDate() + (7 - start.getDay()) % 7); end.setHours(23, 59, 59, 999);
    return { start: start.getTime(), end: end.getTime() };
  }

  /**
   * Prossimi: le sessioni di questa settimana, da oggi a domenica, di tutti i campionati.
   * Quelle di oggi restano anche dopo la fine (con il link ai risultati).
   */
  function renderUpcoming() {
    const now = Date.now();
    const week = thisWeek();
    const live = [], items = [], later = [], failed = [];
    let featured = null;      // la prossima gara di tutti i campionati, anche oltre questa settimana

    upcomingSeries().forEach(id => {
      const s = Paddock.series[id];
      const d = state.data[id];
      if (!d) { failed.push(s); return; }
      d.weekends.forEach((w, wi) => w.sessions.forEach((sess, si) => {
        if (sess.kind !== 'race' || !isVisible(sess) || sess.start.getTime() <= now) return;
        if (!featured || sess.start < featured.session.start) featured = { series: s, weekend: w, session: sess, href: Route.session(id, w, sess) };
      }));
      d.weekends.forEach((w, wi) => w.sessions.forEach((sess, si) => {
        const t0 = sess.start.getTime(), t1 = sess.end.getTime();
        if (!isVisible(sess) || t0 > week.end || (t1 <= now && t0 < week.start)) return;
        const it = { series: s, weekend: w, session: sess, href: Route.session(id, w, sess) };
        (t0 <= now && t1 > now ? live : items).push(it);
      }));
      // Più avanti: il prossimo weekend dopo questa settimana; a stagione finita, quando riparte la prossima
      const next = d.weekends.find(w => (firstStart(w) || 0) > week.end);
      if (next) {
        const at = firstStart(next);
        later.push({ series: s, id, date: shortDate(at), title: next.name, sub: `${U.dateRange(next)} · ${inDays(at)}`, at, href: Route.races(id, next.id) });
      } else if (seasonOver(d)) later.push({ ...nextSeasonItem(s, d), id });
    });

    items.sort((a, b) => a.session.start - b.session.start);
    later.sort((a, b) => a.at - b.at);
    // Moto2 e Moto3 ripartono con la MotoGP: una riga sola
    const mgp = later.find(l => l.id === 'motogp');
    const same = later.filter(l => (l.id === 'moto2' || l.id === 'moto3') && mgp && l.title === mgp.title && l.at === mgp.at);
    if (same.length) mgp.sub += ` · anche ${same.map(l => l.series.name).join(' e ')}`;
    const laterRows = later.filter(l => !same.includes(l));

    // Freschezza: l'ultima volta che il robot ha controllato i siti (MotoGP e SBK)
    const freshAt = state.status?.run ? new Date(state.status.run) : null;
    $app.innerHTML = V.upcoming({ live: live.length ? live : [], items, later: laterRows, failed, featured: live.length ? null : featured, notices: healthNotices(upcomingSeries()), freshAt });
  }

  const shortDate = ms => new Date(ms).toLocaleDateString(Paddock.config.locale, { day: 'numeric', month: 'short' }).replace('.', '');
  /** "domani", "tra 5 giorni" (giorni di calendario) */
  function inDays(ms) {
    const a = new Date(); a.setHours(0, 0, 0, 0);
    const b = new Date(ms); b.setHours(0, 0, 0, 0);
    const n = Math.round((b - a) / DAY);
    return n <= 0 ? 'oggi' : n === 1 ? 'domani' : `tra ${n} giorni`;
  }

  /** Riga di "Più avanti" per un campionato a stagione finita */
  function nextSeasonItem(s, d) {
    const n = d.next;
    if (!n) return { series: s, date: '–', title: `Stagione ${Number(d.season) + 1}`, sub: 'Calendario non ancora pubblicato', at: Infinity };
    return {
      series: s,
      date: shortDate(n.start.getTime()),
      title: `Stagione ${n.season}`,
      sub: n.weekendName || '',
      at: n.start.getTime(),
    };
  }

  /** In fondo a Gare, a stagione finita: "Stagione 2026 conclusa · campione ... · Mondiale ›" */
  function seasonLinkInfo(d) {
    if (!seasonOver(d)) return null;
    const st = state.standings[seriesId()];
    const sameSeason = st && (!st.season || String(st.season) === String(d.season));
    const top = sameSeason ? st.tables[0]?.rows?.[0] : null;
    return { season: d.season, champion: top && String(top.pos) === '1' ? top.name : null, href: Route.standings(seriesId()) };
  }

  /** Freschezza dei dati: MotoGP e SBK l'ultimo controllo del robot, F1 quando l'app li ha scaricati */
  function freshOf(id, fallback) {
    const ok = state.status?.series?.[id]?.ok;
    return ok ? new Date(ok) : fallback || null;
  }

  function renderRaces() {
    const d = current();
    if (!d) return;
    syncWeekend(d);
    const w = d.weekends[d.index];
    const visible = visibleSessions(w);
    // Sessione dall'indirizzo (es. #/gare/motogp/2026-VAL/RAC)
    const fromRoute = state.sessionId ? w.sessions.findIndex(s => s.id === state.sessionId) : -1;
    state.sessionIdx = fromRoute === -1 ? null : fromRoute;
    const chosen = visible.includes(state.sessionIdx) ? state.sessionIdx : null;

    // Telefono con una sessione aperta: solo la classifica
    if (!isWide() && chosen !== null) {
      $app.innerHTML = `<div class="pane-detail">${V.sessionShell(w, w.sessions[chosen], series(), 1)}</div>`;
      loadResults(w, w.sessions[chosen]);
      return;
    }

    const detailIdx = isWide() ? (chosen ?? defaultSession(w, visible)) : null;
    const weekendHtml = V.weekend({
      weekends: d.weekends,
      index: d.index,
      season: d.season,
      visible,
      hiddenCount: w.sessions.length - visible.length,
      selected: detailIdx,
      isCurrent: d.index === d.currentIndex,
      seasonLink: d.index === d.currentIndex ? seasonLinkInfo(d) : null,
      circuit: circuitOf(w),
      circuitHref: circuitOf(w) ? Route.circuit(seriesId(), w.id) : null,
      sessionHref: s => Route.session(seriesId(), w, s),
      notices: healthNotices([seriesId()]),
      source: series().source,
      freshAt: freshOf(seriesId(), d.fetchedAt),
    });

    if (!isWide()) {
      $app.innerHTML = `<div class="pane-weekend">${weekendHtml}</div>`;
      fillWeather(w);
      return;
    }

    const detail = detailIdx === null
      ? V.message('Nessuna sessione', 'Il filtro nasconde tutte le sessioni.')
      : V.sessionShell(w, w.sessions[detailIdx], series());
    fillWeatherLater(w);
    $app.innerHTML = `
      <div class="layout">
        <div class="pane-weekend">${weekendHtml}</div>
        <section class="pane-detail" aria-label="Classifica della sessione">${detail}</section>
      </div>`;
    if (detailIdx !== null) loadResults(w, w.sessions[detailIdx]);
  }

  let resultsToken = 0;
  let lastResults = null;       // l'ultima classifica mostrata: si ridisegna cambiando il tipo di distacco
  async function loadResults(weekend, session) {
    const $res = document.getElementById('results');
    if (!$res) return;
    const now = new Date();
    const status = U.sessionStatus(session, now);

    if (status === 'next') {
      $res.innerHTML = V.message('Non ancora disputata', `Inizia ${U.until(session.start - now)}.`);
      // il testo "tra ..." segue l'orologio (tick)
      const p = $res.querySelector('.msg p');
      if (p) p.innerHTML = `Inizia <span data-until="${session.start.getTime()}">${U.esc(U.until(session.start - now))}</span>.`;
      return;
    }

    const token = ++resultsToken;
    const s = series();
    try {
      const { rows, source, fastestLap, lapRecord } = await s.getResults(current().season, weekend, session);
      if (token !== resultsToken) return;           // nel frattempo hai aperto altro
      if (!rows.length) {
        $res.innerHTML = status === 'live'
          ? V.message('Sessione in corso', 'La classifica sarà disponibile a fine sessione.')
          : V.message('Classifica non ancora disponibile', 'Di solito arriva entro qualche ora dalla fine.', RETRY);
        announce('Classifica non ancora disponibile');
        return;
      }
      lastResults = { rows, source, fastestLap, lapRecord, caption: `Classifica ${session.label}, ${weekend.name}`, advance: s.advance?.[session.id] };
      $res.innerHTML = V.results({ ...lastResults, gapMode: state.gapMode });
      announce(`Classifica ${session.label} caricata, ${rows.length} piloti`);
    } catch (err) {
      console.error(err);
      if (token === resultsToken) {
        $res.innerHTML = V.message('Impossibile caricare la classifica', 'Controlla la connessione e riprova.', RETRY);
        announce('Impossibile caricare la classifica');
      }
    }
  }

  function renderStandings() {
    const id = seriesId();
    const st = state.standings[id];
    if (!st) return;
    if (!st.tables.length) {
      $app.innerHTML = V.message('Classifica non disponibile', 'Potrebbe non essere ancora stata pubblicata.', RETRY);
      return;
    }
    const d = current();
    const t = st.tables.find(x => x.id === state.standingsTab[id]) || st.tables[0];
    const first = t === st.tables[0];
    const champions = Paddock.titles.champions(id, st, d);
    const contenders = Paddock.titles.contenders(id, st, d);
    const progress = first ? st.progress : null;
    // Andamento: piloti per la prima classifica, squadre o costruttori per le altre (se calcolato)
    const entries = first ? st.progress?.riders : st.progress?.groups?.[t.id];
    const season = d?.season || st.season || '';

    // In cima: il campione di questa classifica, o chi è ancora in corsa
    let summary = null;
    const top = t.rows[0];
    if (champions[t.id] && top) {
      const p = progress?.riders.find(r => r.name === top.name);
      const next = d?.next ? `si riparte ${U.fmtLong(d.next.start)}${d.next.weekendName ? ' · ' + d.next.weekendName : ''}` : '';
      summary = {
        kind: 'champion',
        title: first ? `Campione del mondo ${season}` : `${t.label}: campione ${season}`,
        name: top.name, points: top.points,
        sub: [top.team ? U.shortTeam(top.team) : '', p ? `${p.wins} ${p.wins === 1 ? 'vittoria' : 'vittorie'}` : '', seasonOver(d) ? next : ''].filter(Boolean).join(' · '),
      };
    } else if (contenders[t.id] && top) {
      const c = contenders[t.id];
      const what = [c.races ? `${c.races} ${c.races === 1 ? 'gara' : 'gare'}` : '', c.sprints ? `${c.sprints} sprint` : ''].filter(Boolean).join(' e ');
      summary = { kind: 'race', leader: top, list: c.list, points: c.points, what };
    }

    $app.innerHTML = V.standings({
      series: series(), season, over: d ? seasonOver(d) : false,
      tables: st.tables, table: t,
      notices: healthNotices([id]),
      champion: !!champions[t.id],
      summary, progress,
      chart: !!(entries?.length && st.progress.rounds.length > 1),
      chartError: !st.progress && st.progressError,
      riderHref: progress ? name => Route.rider(id, name) : null,
      showAll: !!state.showAll[`${id}:${t.id}`],
      source: st.source,
      freshAt: state.status?.series?.[id]?.standingsAt ? new Date(state.status.series[id].standingsAt) : st.updatedAt,
    });
    drawCharts();
  }

  /** Grafico dell'andamento: si disegna a pagina pronta, alla larghezza vera */
  function drawCharts() {
    const st = state.standings[seriesId()];
    if (!st?.progress) return;
    document.querySelectorAll('[data-chart]').forEach(el => {
      const t = st.tables.find(x => x.id === el.dataset.chart);
      const weekends = current()?.weekends || [];
      const roundName = i => weekends.find(w => w.id === st.progress.rounds[i].id)?.country || st.progress.rounds[i].name;
      const entries = t === st.tables[0] ? st.progress.riders : st.progress.groups?.[t.id];
      if (t && entries) V.drawProgress(el, st.progress.rounds, entries, t.rows.slice(0, 4), roundName, t === st.tables[0]);
    });
  }

  // Finestra ridimensionata (computer): il grafico si ridisegna alla nuova larghezza
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (state.view === 'standings') drawCharts(); }, 150);
  });

  /** Pagina del circuito (#/circuito/<campionato>/<weekend>) */
  function renderCircuit() {
    const d = current();
    if (!d) return;
    syncWeekend(d);
    const w = d.weekends[d.index];
    const c = circuitOf(w);
    $app.innerHTML = c
      ? `<div class="detail-page">${V.circuitPage(c, w, series())}</div>`
      : `${V.detailHead(w.circuit || w.name)}${V.message('Scheda del circuito non disponibile')}`;
  }

  /** Pagina del pilota (#/pilota/<campionato>/<nome>) */
  function renderRider() {
    const st = state.standings[seriesId()];
    const p = st?.progress?.riders.find(r => r.name === state.riderName);
    if (!p) {
      $app.innerHTML = `${V.detailHead(state.riderName || 'Pilota')}${V.message('Risultati del pilota non disponibili')}`;
      return;
    }
    const row = st.tables[0]?.rows.find(r => r.name === p.name);
    const weekends = current()?.weekends || [];
    $app.innerHTML = `<div class="detail-page">${V.riderPage(p, row, st.progress.rounds, wid => weekends.find(w => w.id === wid) || null, series())}</div>`;
  }

  /** Carica ciò che serve alla sezione aperta e disegna */
  // Ogni show() ha un numero: se nel frattempo ne è partito un altro (hai cambiato
  // sezione o campionato), la risposta arrivata in ritardo non ridisegna niente
  let showToken = 0;

  async function show(force = false) {
    const token = ++showToken;
    renderChrome();

    if (state.view === 'upcoming') {
      if (force || upcomingSeries().some(id => !state.data[id])) {
        $app.innerHTML = V.skeleton(8);
        announce('Caricamento');
      }
      // Ognuno per conto suo: se un campionato non risponde, gli altri si vedono lo stesso
      await Promise.all([
        ensureStatus(force),
        ...upcomingSeries().map(id => ensureCalendar(id, force).catch(err => console.error(err))),
      ]);
      if (token === showToken && state.view === 'upcoming') render();
      return;
    }

    const needsStandings = state.view === 'standings' || state.view === 'rider';
    const needsLoad = force || !current() || (needsStandings && !state.standings[seriesId()]);
    if (needsLoad) {
      $app.innerHTML = V.skeleton();
      announce('Caricamento');
    }
    try {
      await Promise.all([ensureCalendar(seriesId(), force), ensureStatus(force),
        state.view === 'races' || state.view === 'circuit' ? ensureCircuits() : null]);
      if (needsStandings) await ensureStandings(force);
      // A stagione finita Gare mostra il campione: serve la classifica (se non arriva, pazienza)
      else if (seasonOver(current())) await ensureStandings(force).catch(err => console.warn(err));
      if (token === showToken) render();
    } catch (err) {
      console.error(err);
      if (token !== showToken) return;
      const what = needsStandings ? 'la classifica mondiale' : 'il calendario';
      $app.innerHTML = V.message(`Impossibile caricare ${what}`, 'Controlla la connessione e riprova.', RETRY);
      announce(`Impossibile caricare ${what}`);
    }
  }

  function focusEl(sel) {
    const el = document.querySelector(sel);
    if (el) el.focus({ preventScroll: true });
    return !!el;
  }

  /* ---------------- Router: ogni schermata ha il suo indirizzo ----------------
     #/prossimi
     #/gare/<campionato>[/<weekend>[/<sessione>]]     es. #/gare/motogp/2026-VAL/RAC
     #/mondiale/<campionato>[/<classifica>]           es. #/mondiale/motogp/teams
     #/circuito/<campionato>/<weekend>
     #/pilota/<campionato>/<nome>
     Ricaricando si resta dove si era; il tasto indietro (e lo swipe su iPhone) torna alla schermata prima. */

  const enc = encodeURIComponent;
  const Route = {
    upcoming: () => '#/prossimi',
    races: (id, wid) => `#/gare/${id}${wid ? '/' + enc(wid) : ''}`,
    session: (id, w, s) => `#/gare/${id}/${enc(w.id)}/${enc(s.id)}`,
    standings: (id, table) => `#/mondiale/${id}${table ? '/' + enc(table) : ''}`,
    circuit: (id, wid) => `#/circuito/${id}/${enc(wid)}`,
    rider: (id, name) => `#/pilota/${id}/${enc(name)}`,
  };
  const ROUTE_VIEW = { prossimi: 'upcoming', gare: 'races', mondiale: 'standings', circuito: 'circuit', pilota: 'rider' };

  function parseHash(h = location.hash) {
    const [k, id, a, b] = h.replace(/^#\/?/, '').split('/').map(x => decodeURIComponent(x || ''));
    const view = ROUTE_VIEW[k] || 'upcoming';
    const series = Paddock.series[id] ? id : null;
    return { view, series, weekend: (view === 'races' || view === 'circuit') ? a || null : null,
      session: view === 'races' ? b || null : null, table: view === 'standings' ? a || null : null,
      rider: view === 'rider' ? a || null : null };
  }

  /** Porta lo stato dell'app su quello che dice l'indirizzo, poi disegna */
  const scrollBy = new Map();     // posizione di scorrimento di ogni indirizzo, per il tasto indietro
  function applyRoute({ restore = false } = {}) {
    const r = parseHash();
    const prevKey = `${state.view}|${state.sessionId}|${state.riderName}`;
    state.view = r.view;
    if (r.series) {
      const g = Paddock.groups.find(x => x.series.includes(r.series));
      state.groupId = g.id;
      if (g.series.length > 1) state.classBy[g.id] = r.series;
      store.set('paddock:group', state.groupId);
      store.set('paddock:class', state.classBy);
    } else if (r.view !== 'upcoming' && !location.hash.startsWith('#/prossimi')) {
      // Indirizzo senza campionato (es. #/gare): quello scelto l'ultima volta
      history.replaceState(history.state, '', r.view === 'standings' ? Route.standings(seriesId()) : Route.races(seriesId()));
    }
    if (r.view === 'races' || r.view === 'circuit') {
      const old = state.weekendBy[state.groupId];
      if (r.weekend) state.weekendBy[state.groupId] = { id: r.weekend, start: old?.id === r.weekend ? old.start : 0 };
      else delete state.weekendBy[state.groupId];
    }
    state.sessionId = r.session;
    state.riderName = r.rider;
    if (r.view === 'standings' && r.table) state.standingsTab[seriesId()] = r.table;

    const changed = prevKey !== `${state.view}|${state.sessionId}|${state.riderName}`;
    show().then(() => {
      if (restore && scrollBy.has(location.hash)) window.scrollTo(0, scrollBy.get(location.hash));
      else if (changed) window.scrollTo(0, 0);
      if (changed) focusEl('#detail-title') || focusEl('#page-title') || focusEl('#weekend-title');
    });
  }

  /** Va a un indirizzo. replace: senza nuova voce nella cronologia (frecce dei weekend, schede, filtri) */
  function navigate(hash, { replace = false } = {}) {
    if (hash === location.hash) return;
    scrollBy.set(location.hash, window.scrollY);
    if (replace) history.replaceState(history.state, '', hash);
    else history.pushState({ pw: 1 }, '', hash);
    applyRoute();
  }

  window.addEventListener('popstate', () => applyRoute({ restore: true }));

  // Tutti i collegamenti interni (a[data-nav]) passano dal router
  document.addEventListener('click', e => {
    const a = e.target.closest('a[data-nav]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    // Sul computer scegliere una sessione cambia solo la colonna di destra: niente nuova voce
    const replace = a.dataset.session != null && isWide();
    navigate(a.getAttribute('href'), { replace });
    if (replace) focusEl(`[data-session="${a.dataset.session}"]`);
  });

  /** Indietro: la schermata precedente se si è arrivati da qui, altrimenti la "madre" */
  function goBack() {
    if (history.state?.pw) { history.back(); return; }
    const r = parseHash();
    const id = seriesId();
    if (r.view === 'rider') navigate(Route.standings(id), { replace: true });
    else if (r.view === 'circuit' || r.session) navigate(Route.races(id, r.weekend), { replace: true });
    else navigate(Route.upcoming(), { replace: true });
  }

  /* ---------------- Eventi: barra superiore ---------------- */
  $tabs.addEventListener('click', e => {
    const b = e.target.closest('[data-group]');
    if (!b || b.dataset.group === state.groupId) return;
    const g = Paddock.getGroup(b.dataset.group);
    const id = g.series.includes(state.classBy[g.id]) ? state.classBy[g.id] : g.series[0];
    navigate(state.view === 'standings' ? Route.standings(id) : Route.races(id, state.weekendBy[g.id]?.id), { replace: true });
  });

  $classes.addEventListener('click', e => {
    const b = e.target.closest('[data-class]');
    if (!b || b.dataset.class === seriesId()) return;
    // MotoGP, Moto2 e Moto3 condividono il weekend
    navigate(state.view === 'standings' ? Route.standings(b.dataset.class) : Route.races(b.dataset.class, state.weekendBy[state.groupId]?.id), { replace: true });
  });

  $views.addEventListener('click', e => {
    const b = e.target.closest('[data-view]');
    if (!b) return;
    const v = b.dataset.view;
    navigate(v === 'upcoming' ? Route.upcoming() : v === 'standings' ? Route.standings(seriesId()) : Route.races(seriesId(), state.weekendBy[state.groupId]?.id));
  });

  $refresh.addEventListener('click', refresh);

  async function refresh() {
    $refresh.classList.add('spinning');
    $refresh.setAttribute('aria-busy', 'true');
    Paddock.cache.clearRecent();
    const ids = state.view === 'upcoming' ? upcomingSeries() : [seriesId()];
    ids.forEach(id => { delete state.data[id]; delete state.standings[id]; });
    await show(true);       // il weekend scelto resta: lo ripristina syncWeekend
    $refresh.classList.remove('spinning');
    $refresh.removeAttribute('aria-busy');
    announce('Dati aggiornati');
  }

  /* ---------------- Eventi: contenuto ---------------- */

  /** Cambia weekend (frecce, calendario): l'indirizzo cambia senza nuova voce nella cronologia */
  function goWeekend(i) {
    const d = current();
    const w = d.weekends[i];
    navigate(Route.races(seriesId(), i === d.currentIndex ? null : w.id), { replace: true });
    announce(w.name);
  }

  $app.addEventListener('click', e => {
    const go = e.target.closest('[data-go]');
    if (go) {
      goWeekend(current().index + Number(go.dataset.go));
      setTimeout(() => focusEl(`[data-go="${go.dataset.go}"]:not(:disabled)`) || focusEl('#weekend-title'), 0);
      return;
    }

    if (e.target.closest('[data-go-current]')) { goWeekend(current().currentIndex); return; }

    if (e.target.closest('[data-open-season]')) { openSeason(); return; }

    if (e.target.closest('[data-retry]')) { refresh(); return; }

    if (e.target.closest('[data-back]')) { goBack(); return; }

    if (e.target.closest('[data-open-settings]')) { openSettings(); return; }

    const gm = e.target.closest('[data-gap-mode]');
    if (gm && lastResults) {
      state.gapMode = gm.dataset.gapMode;
      store.set('paddock:gapmode', state.gapMode);
      const $res = document.getElementById('results');
      if ($res) $res.innerHTML = V.results({ ...lastResults, gapMode: state.gapMode });
      focusEl(`[data-gap-mode="${state.gapMode}"]`);
      return;
    }

    if (e.target.closest('[data-show-all]')) {
      const key = `${seriesId()}:${state.standingsTab[seriesId()] || state.standings[seriesId()]?.tables[0]?.id}`;
      state.showAll[key] = !state.showAll[key];
      renderStandings();
      focusEl('[data-show-all]');
      return;
    }

    const tab = e.target.closest('[data-table]');
    if (tab) {
      navigate(Route.standings(seriesId(), tab.dataset.table), { replace: true });
      setTimeout(() => focusEl(`[data-table="${tab.dataset.table}"]`), 0);
    }
  });

  // Rotazione / ridimensionamento: passa da una a due colonne e viceversa
  wideMQ.addEventListener('change', () => { if (current() || state.view === 'upcoming') render(); });

  // Riaprendo l'app dopo un po', aggiorna i conti alla rovescia
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (state.view === 'races' || state.view === 'upcoming') && (current() || state.view === 'upcoming')) rerenderKeepingFocus();
  });

  /* ---------------- Calendario della stagione ---------------- */
  function openSeason() {
    const d = current();
    $season.innerHTML = V.seasonList({
      weekends: d.weekends, index: d.index, currentIndex: d.currentIndex,
      season: d.season, seriesName: group().label,
    });
    $season.showModal();
    const sel = $season.querySelector('[aria-current="true"]');
    if (sel) { sel.scrollIntoView({ block: 'center' }); sel.focus(); }
  }

  $season.addEventListener('click', e => {
    if (e.target === $season || e.target.closest('[data-close]')) { $season.close(); return; }
    const pick = e.target.closest('[data-pick]');
    if (!pick) return;
    $season.close();
    goWeekend(Number(pick.dataset.pick));
    window.scrollTo(0, 0);
    setTimeout(() => focusEl('#weekend-title'), 0);
  });

  /* ---------------- Impostazioni: filtro sessioni e tema ---------------- */
  document.getElementById('open-settings').addEventListener('click', openSettings);

  // Riga in fondo alla pagina: apre le Impostazioni direttamente su "Informazioni"
  document.getElementById('footer').addEventListener('click', e => {
    if (!e.target.closest('[data-open-about]')) return;
    openSettings();
    const about = document.getElementById('about');
    about.scrollIntoView({ block: 'start' });
    about.querySelector('summary')?.focus();
  });

  function openSettings() {
    $dialog.querySelectorAll('#filter-set input').forEach(i => { i.checked = !!state.filter[i.name]; });
    $dialog.querySelectorAll('#upcoming-set input').forEach(i => { i.checked = state.upcoming[i.name] !== false; });
    $dialog.querySelectorAll('#theme-set input').forEach(i => { i.checked = i.value === state.theme; });
    $dialog.showModal();
  }

  $dialog.addEventListener('change', e => {
    const input = e.target;
    if (input.closest('#filter-set')) {
      state.filter[input.name] = input.checked;
      store.set('paddock:filter', state.filter);
    }
    if (input.closest('#upcoming-set')) {
      state.upcoming[input.name] = input.checked;
      store.set('paddock:upcoming', state.upcoming);
      if (state.view === 'upcoming') { show(); return; }      // carica i calendari appena attivati
    }
    if (input.name === 'theme') {
      state.theme = input.value;
      store.set('paddock:theme', state.theme);
    }
    if (current() || state.view === 'upcoming') render();
  });

  // Tocco fuori dalla finestra = chiudi
  $dialog.addEventListener('click', e => { if (e.target === $dialog) $dialog.close(); });

  // Niente inviti automatici a installare l'app (Chrome, Edge): chi la vuole la installa dal menu del browser
  window.addEventListener('beforeinstallprompt', e => e.preventDefault());

  /* ---------------- Avvio: dall'indirizzo (vuoto = Prossimi) ---------------- */
  applyRoute();
})();
