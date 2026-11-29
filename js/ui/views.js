/* ==========================================================
   Schermate dell'app. Ricevono dati già pronti e producono HTML.
   Non sanno nulla di API: funzionano uguale per ogni campionato.
   ========================================================== */

(function () {
  const U = Paddock.utils;
  const esc = U.esc;
  const { locale } = Paddock.config;

  // Corona per i campioni (decorativa: il testo per VoiceOver è accanto)
  const CROWN = '<svg class="crown" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8.5l4.5 3.5L12 5l4.5 7L21 8.5 19.2 18H4.8L3 8.5z" fill="currentColor"/><rect x="4.8" y="19.2" width="14.4" height="1.8" rx=".9" fill="currentColor"/></svg>';

  const KIND_IT = { practice: 'Prove libere', quali: 'Qualifiche', sprintQuali: 'Qualifiche', sprint: 'Sprint', race: 'Gara' };

  const fmtDayHead = d => {
    const s = d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };

  /** "Oggi", "Domani" o "Venerdì 30 ottobre" */
  function dayLabel(d, now = new Date()) {
    const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
    if (days === 0) return 'Oggi';
    if (days === 1) return 'Domani';
    return fmtDayHead(d);
  }

  /** Raggruppa elementi consecutivi con lo stesso giorno: [{ date, items }] */
  function byDay(items, dateOf) {
    const days = [];
    items.forEach(it => {
      const d = dateOf(it);
      const last = days[days.length - 1];
      if (last && last.date.toDateString() === d.toDateString()) last.items.push(it);
      else days.push({ date: d, items: [it] });
    });
    return days;
  }

  /** Colori del campionato come variabili CSS (vedi .badge-series in style.css) */
  const seriesVars = t =>
    `--c:${esc(t.accent)};--oc:${esc(t.onAccent)};--ctd:${esc(t.textDark)};--ctl:${esc(t.textLight)}`;

  /** Etichetta del campionato: piena, tenue o solo bordo secondo il tema */
  const seriesBadge = s =>
    `<span class="badge-series is-${esc(s.theme.badge || 'solid')}" style="${seriesVars(s.theme)}">${esc(s.name)}</span>`;

  /** Sagoma del circuito (decorativa: il nome è sempre scritto accanto) */
  const trackSvg = o =>
    `<svg class="track" viewBox="${esc(o.viewBox)}" aria-hidden="true"><path d="${esc(o.d)}"/></svg>`;

  /** "4554" metri -> "4,55 km" */
  const km = m => (m / 1000).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' km';
  const meters = m => Number(m).toLocaleString(locale) + ' m';

  Paddock.ui.views = {
    /**
     * Messaggio centrato (errori, "in arrivo").
     * @param action  { label, attr } pulsante opzionale, es. { label: 'Riprova', attr: 'data-retry' }
     */
    message(title, text = '', action = null) {
      return `<div class="msg">
        ${title ? `<b>${esc(title)}</b>` : ''}${text ? `<p>${esc(text)}</p>` : ''}
        ${action ? `<button type="button" class="btn" ${action.attr}>${esc(action.label)}</button>` : ''}
      </div>`;
    },

    /** Avvisi sui dati (robot fermo o in errore): [testo] */
    notices(list) {
      if (!list?.length) return '';
      return `<div class="notice" role="status">${list.map(t => `<p>${esc(t)}</p>`).join('')}</div>`;
    },

    /** Righe grigie animate mentre si carica */
    skeleton(rows = 6) {
      return `<div class="skeleton" aria-hidden="true">
        <div class="sk sk-title"></div>
        <div class="card">${'<div class="sk-row"><span class="sk"></span><span class="sk"></span></div>'.repeat(rows)}</div>
      </div>`;
    },

    /**
     * Gruppo di pulsanti a scelta singola. items = [{ id, label, icon?, theme? }]
     * Con theme il pulsante mostra il colore del campionato (pallino o stile dell'etichetta).
     */
    seg(items, currentId, attr) {
      return items.map(it => {
        const series = it.theme ? ` class="has-series is-${esc(it.theme.badge || 'solid')}" style="${seriesVars(it.theme)}"` : '';
        return `<button type="button"${series} data-${attr}="${esc(it.id)}" aria-pressed="${it.id === currentId}">${it.icon || ''}<span>${esc(it.label)}</span></button>`;
      }).join('');
    },

    /** "Dati: Jolpica · aggiornati alle 17:42" (verb: "aggiornati", "scaricati") */
    source(source, updatedAt, verb = 'aggiornati') {
      if (!source && !updatedAt) return '';
      const parts = [];
      if (source) parts.push(`Dati: ${esc(source)}`);
      if (updatedAt) parts.push(`${verb} ${updatedAt.toDateString() === new Date().toDateString() ? 'alle' : 'il ' + esc(U.fmtDayMonth(updatedAt)) + ' alle'} ${U.fmtTime(updatedAt)}`);
      return `<p class="source">${parts.join(' · ')}</p>`;
    },

    /* ---------------- Prossimi (tutti i campionati) ---------------- */

    /**
     * @param o.live     [{ series, weekend, session, key }]  sessioni in corso
     * @param o.items    [{ series, weekend, session, key }]  da oggi a domenica, in ordine (anche le concluse di oggi)
     * @param o.later    [{ series, title, sub }]  campionati senza sessioni questa settimana: il prossimo weekend o la prossima stagione
     * @param o.failed   [series]  campionati non caricati
     * @param o.featured { series, weekend, session, key }  la prossima gara, in evidenza (o null)
     */
    upcoming(o) {
      const now = new Date();
      const row = it => {
        const s = it.session;
        const st = U.sessionStatus(s, now);
        const live = st === 'live', done = st === 'done';
        const when = live ? 'in corso' : `${U.fmtLong(s.start)}, ore ${U.fmtTime(s.start)}${done ? ', conclusa, apri la classifica' : ''}`;
        return `<li>
          <button type="button" class="up-row${s.kind === 'race' ? ' is-race' : ''}${live ? ' live' : ''}${done ? ' done' : ''}" data-up="${esc(it.key)}"
            aria-label="${esc(`${it.series.fullName}, ${s.label}, ${it.weekend.name}, ${when}`)}">
            <span class="time" aria-hidden="true">${live ? 'Live' : s.tbc ? 'da def.' : U.fmtTime(s.start)}</span>
            <span class="up-main" aria-hidden="true">
              <span class="up-title">${seriesBadge(it.series)}<span class="name">${esc(s.label)}</span></span>
              <span class="up-sub">${esc(it.weekend.name)}</span>
            </span>
            ${done ? '<span class="done-mark" aria-hidden="true">Risultati</span>' : ''}
            <span class="chev" aria-hidden="true">›</span>
          </button>
        </li>`;
      };

      const live = o.live.length ? `
        <section class="group" aria-labelledby="up-live">
          <h2 class="group-head live-head" id="up-live">In corso ora</h2>
          <ul class="list card">${o.live.map(row).join('')}</ul>
        </section>` : '';

      const days = byDay(o.items, it => it.session.start).map((d, i) => `
        <section class="group" aria-labelledby="up-d${i}">
          <h2 class="group-head" id="up-d${i}">${esc(dayLabel(d.date, now))}</h2>
          <ul class="list card">${d.items.map(row).join('')}</ul>
        </section>`).join('');

      const empty = !o.live.length && !o.items.length
        ? `<div class="card">${this.message('Nessuna sessione questa settimana', o.later.length ? 'Ecco quando si riparte.' : '')}</div>`
        : '';

      const later = o.later.length ? `
        <section class="group" aria-labelledby="up-later">
          <h2 class="group-head" id="up-later">Più avanti</h2>
          <ul class="list card">${o.later.map(l => `
            <li><div class="later-row">
              ${seriesBadge(l.series)}
              <span class="up-main">
                <span class="name">${esc(l.title)}</span><span class="up-sub">${esc(l.sub)}</span>
              </span>
            </div></li>`).join('')}
          </ul>
        </section>` : '';

      const failed = o.failed.length
        ? `<p class="filter-note"><span>${esc(o.failed.map(s => s.name).join(', '))} non ${o.failed.length === 1 ? 'disponibile' : 'disponibili'}</span>
           <button type="button" class="link-btn" data-retry>Riprova</button></p>`
        : '';

      // Riquadro "Prossima gara": la cosa che si cerca aprendo l'app
      const f = o.featured;
      const featured = f ? `
        <section class="up-feat" aria-labelledby="up-feat-title">
          <h2 class="group-head" id="up-feat-title">Prossima gara</h2>
          <button type="button" class="feat-card" data-up="${esc(f.key)}" style="${seriesVars(f.series.theme)}"
            aria-label="${esc(`${f.series.fullName}, ${f.session.label}, ${f.weekend.name}, ${U.fmtLong(f.session.start)}${f.session.tbc ? '' : ', ore ' + U.fmtTime(f.session.start)}, ${U.until(f.session.start - now)}`)}">
            <span class="feat-top" aria-hidden="true">${seriesBadge(f.series)}<span>${esc(f.session.label)}</span></span>
            <span class="feat-name" aria-hidden="true"><span class="feat-flag">${f.weekend.flag}</span><b>${esc(f.weekend.name)}</b></span>
            <span class="feat-when" aria-hidden="true">${esc(U.fmtLong(f.session.start))}${f.session.tbc ? '' : ' · ore ' + U.fmtTime(f.session.start)}</span>
            <span class="feat-count" aria-hidden="true" data-until="${f.session.start.getTime()}">${esc(U.until(f.session.start - now))}</span>
          </button>
        </section>` : '';

      // Telefono: tutto in colonna. Computer: a sinistra la prossima gara e "Più avanti", a destra i giorni
      return `
        <div class="page-head">
          <h1 id="page-title" tabindex="-1">Prossimi</h1>
          <p>${esc(fmtDayHead(now))}</p>
        </div>
        ${this.notices(o.notices)}
        <div class="up-layout">
          ${featured ? `<div class="up-feat-area">${featured}</div>` : ''}
          <div class="up-week"><div class="up-grid">${live}${days}${empty}${failed}</div></div>
          ${later ? `<div class="up-later-area">${later}</div>` : ''}
        </div>`;
    },

    /* ---------------- Calendario del weekend ---------------- */

    /**
     * @param o.weekends, o.index, o.season
     * @param o.visible       indici delle sessioni da mostrare (dopo il filtro)
     * @param o.hiddenCount   quante sessioni nasconde il filtro
     * @param o.selected      indice della sessione aperta a destra (solo computer)
     * @param o.isCurrent     true se è il weekend in corso / prossimo
     */
    weekend(o) {
      const w = o.weekends[o.index];
      const now = new Date();
      const nextIdx = o.isCurrent ? w.sessions.findIndex(s => s.end > now) : -1;

      const row = i => {
        const s = w.sessions[i];
        const st = U.sessionStatus(s, now);
        const isNext = i === nextIdx && st === 'next';
        let badge = '';
        if (st === 'live') badge = 'In corso';
        else if (isNext) badge = U.until(s.start - now);

        const cls = ['sess', st, s.kind === 'race' ? 'is-race' : '', isNext ? 'is-next' : ''].join(' ');
        const when = s.tbc ? 'orario da definire' : `${U.fmtLong(s.start)}, ore ${U.fmtTime(s.start)}`;
        const state = st === 'done' ? 'conclusa, apri la classifica' : st === 'live' ? 'in corso' : isNext ? 'prossima sessione, {t}' : 'in programma';
        const label = `${s.label}, ${when}, ${state}`;
        // Il conto alla rovescia si aggiorna da solo (js/app.js, tick): {t} è il segnaposto nell'etichetta per VoiceOver
        const until = isNext ? ` data-until="${s.start.getTime()}"` : '';

        return `<li>
          <button type="button" class="${cls}" data-session="${i}"
            ${o.selected === i ? 'aria-current="true"' : ''}
            ${isNext ? `data-aria-until="${s.start.getTime()}" data-aria-tpl="${esc(label)}"` : ''}
            aria-label="${esc(label.replace('{t}', badge))}">
            <span class="time" aria-hidden="true">${s.tbc ? 'da def.' : U.fmtTime(s.start)}</span>
            <span class="name" aria-hidden="true">${esc(s.label)}</span>
            ${badge ? `<span class="badge" aria-hidden="true"${until}>${esc(badge)}</span>` : ''}
            ${st === 'done' ? '<span class="done-mark" aria-hidden="true">Risultati</span>' : ''}
            <span class="chev" aria-hidden="true">›</span>
          </button>
        </li>`;
      };

      // Sessioni raggruppate per giorno: si legge "venerdì → sabato → domenica"
      const list = !w.sessions.length
        ? `<div class="card">${this.message('Orari non ancora pubblicati', `Il weekend è in programma ${U.dateRange(w) ? 'il ' + U.dateRange(w) : 'più avanti'}: gli orari delle sessioni arrivano di solito qualche settimana prima.`)}</div>`
        : o.visible.length
        ? byDay(o.visible, i => w.sessions[i].start).map(d => `
            <section class="group">
              <h2 class="group-head">${esc(fmtDayHead(d.date))}</h2>
              <ul class="list card">${d.items.map(row).join('')}</ul>
            </section>`).join('')
        : `<div class="card">${this.message('Nessuna sessione da mostrare', 'Il filtro nasconde tutte le sessioni di questo weekend.', { label: 'Modifica filtro', attr: 'data-open-settings' })}</div>`;

      const note = o.hiddenCount && o.visible.length
        ? `<p class="filter-note"><span>${o.hiddenCount} ${o.hiddenCount === 1 ? 'sessione nascosta' : 'sessioni nascoste'} dal filtro</span>
           <button type="button" class="link-btn" data-open-settings>Modifica filtro</button></p>`
        : '';

      // Riquadro "prossima sessione": la cosa che si cerca aprendo l'app
      const liveIdx = o.isCurrent ? w.sessions.findIndex(s => U.sessionStatus(s, now) === 'live') : -1;
      const focusIdx = liveIdx !== -1 ? liveIdx : nextIdx;
      const f = focusIdx !== -1 ? w.sessions[focusIdx] : null;
      const nextUp = f ? `
        <div class="next-up${liveIdx !== -1 ? ' is-live' : ''}">
          <span class="next-label">${liveIdx !== -1 ? 'In corso ora' : 'Prossima sessione'}</span>
          <span class="next-main"><b>${esc(f.label)}</b>${liveIdx === -1 ? `<span class="count" data-until="${f.start.getTime()}">${esc(U.until(f.start - now))}</span>` : ''}</span>
          <span class="next-when">${esc(U.fmtLong(f.start))}${f.tbc ? '' : ' · ore ' + U.fmtTime(f.start)}</span>
        </div>` : '';

      const winners = w.winners?.length
        ? `<p class="winners">${w.winners.map(x => `<span>${w.winners.length > 1 ? esc(x.label) + ': ' : 'Vincitore: '}<b>${esc(x.name)}</b></span>`).join('')}</p>`
        : '';

      return `
        ${this.notices(o.notices)}
        ${o.seasonEnd ? this.seasonEnd(o.seasonEnd) : ''}
        <nav class="round-nav" aria-label="Weekend">
          <button type="button" class="arrow" data-go="-1" ${o.index === 0 ? 'disabled' : ''} aria-label="Weekend precedente">‹</button>
          <button type="button" class="round-btn" data-open-season aria-haspopup="dialog">
            Round ${w.round} di ${o.weekends.length}<span aria-hidden="true"> ▾</span><span class="sr-only">, apri il calendario della stagione</span>
          </button>
          <button type="button" class="arrow" data-go="1" ${o.index === o.weekends.length - 1 ? 'disabled' : ''} aria-label="Weekend successivo">›</button>
        </nav>
        ${!o.isCurrent ? `<button type="button" class="link-btn today-btn" data-go-current>Torna al weekend attuale</button>` : ''}
        <section class="hero" aria-labelledby="weekend-title">
          <div class="hero-flag" aria-hidden="true">${w.flag}</div>
          <div class="hero-text">
            <h1 id="weekend-title" tabindex="-1">${esc(w.name)}</h1>
            <p class="hero-when">${esc(U.dateRange(w))}${w.city ? ' · ' + esc(w.city) : ''}</p>
            ${w.circuit ? (o.circuit
              ? `<p><button type="button" class="circuit-link" data-open-circuit aria-haspopup="dialog">${esc(w.circuit)}<span aria-hidden="true"> ›</span><span class="sr-only">, apri la scheda del circuito</span></button></p>`
              : `<p>${esc(w.circuit)}</p>`) : ''}
          </div>
          ${o.circuit?.outline ? `<button type="button" class="hero-track" data-open-circuit aria-hidden="true" tabindex="-1">${trackSvg(o.circuit.outline)}</button>` : ''}
        </section>
        ${winners}
        ${nextUp}
        ${list}
        ${note}
        ${this.source(o.source, o.fetchedAt, o.fetchedVerb || 'scaricati')}`;
    },

    /**
     * Riepilogo di fine stagione, in cima a Gare.
     * @param e { season, champion?: { name, team, points }, championOf, next?: { season, start, weekendName, rounds, flag }, nextSeason }
     */
    seasonEnd(e) {
      const c = e.champion;
      const champ = c ? `
        <p class="se-label">${esc(e.championOf === 'Piloti' || !e.championOf ? 'Campione del mondo' : `Campione del mondo · ${e.championOf}`)}</p>
        <p class="se-champ"><b>${esc(c.name)}</b>${c.team ? `<span>${esc(c.team)}</span>` : ''}<span>${U.points(c.points)} punti</span></p>` : '';
      const n = e.next;
      const next = n
        ? `<p class="se-next">${n.flag ? `<span class="se-flag" aria-hidden="true">${n.flag}</span>` : ''}<span>Stagione ${esc(n.season)}: si riparte <b>${esc(U.fmtLong(n.start))}</b>${n.weekendName ? ` · ${esc(n.weekendName)}` : ''}${n.rounds ? ` · ${n.rounds} round` : ''}</span></p>`
        : `<p class="se-next"><span>Il calendario ${esc(e.nextSeason)} non è ancora stato pubblicato.</span></p>`;
      return `
        <section class="season-end" aria-labelledby="season-end-title">
          <h2 id="season-end-title" class="se-title">Stagione ${esc(e.season)} conclusa</h2>
          ${champ}
          ${next}
          <button type="button" class="link-btn" data-goto-standings>Classifica finale</button>
        </section>`;
    },

    /* ---------------- Calendario della stagione ---------------- */

    seasonList({ weekends, index, currentIndex, season, seriesName }) {
      const now = new Date();
      const items = weekends.map((w, i) => {
        const end = U.weekendEnd(w);
        const done = !!end && end < now;
        let info = '';
        if (w.winners?.length) {
          info = w.winners.map(x => `${w.winners.length > 1 ? esc(x.label) + ': ' : ''}${esc(x.name)}`).join(' · ');
        } else if (i === currentIndex && !done) info = 'Prossimo weekend';
        else if (done) info = 'Concluso';

        return `<li>
          <button type="button" class="season-row${i === currentIndex ? ' is-current' : ''}${done ? ' done' : ''}" data-pick="${i}"
            ${i === index ? 'aria-current="true"' : ''}>
            <span class="season-round" aria-hidden="true">${w.round}</span>
            <span class="season-flag" aria-hidden="true">${w.flag}</span>
            <span class="season-main">
              <span class="name">${esc(w.name)}</span>
              <span class="season-sub">${esc(U.dateRange(w))}${info ? ' · ' + info : ''}</span>
            </span>
          </button>
        </li>`;
      }).join('');

      return `
        <div class="sheet-head">
          <h2 id="season-title">Calendario ${esc(seriesName)} ${esc(season)}</h2>
          <button type="button" class="icon-btn" data-close aria-label="Chiudi">✕</button>
        </div>
        <ol class="list season-list" aria-labelledby="season-title">${items}</ol>`;
    },

    /* ---------------- Scheda del circuito ---------------- */

    circuitSheet(c) {
      const f = c.facts || {};
      const corners = f.cornersLeft != null && f.cornersRight != null
        ? `${f.cornersLeft + f.cornersRight} <small>(${f.cornersLeft} a sinistra, ${f.cornersRight} a destra)</small>` : null;
      const facts = [
        ['Lunghezza', f.length ? km(f.length) : null],
        ['Curve', corners],
        ['Rettilineo più lungo', f.longestStraight ? meters(f.longestStraight) : null],
        ['Larghezza', f.width ? meters(f.width) : null],
        ['Costruito nel', f.opened || null],
        ['Progettista', f.designer ? esc(f.designer) : null],
      ].filter(([, v]) => v != null && v !== '');

      const sources = [
        c.outline ? `Tracciato: ${c.outline.source === 'openstreetmap' ? '© OpenStreetMap contributors' : 'f1-circuits'}` : '',
        facts.length ? `Dati: ${esc(f.source || '')}` : '',
        c.wiki ? `Testo: Wikipedia, licenza CC BY-SA` : '',
      ].filter(Boolean).join(' · ');

      return `
        <div class="sheet-head">
          <h2 id="circuit-title">${esc(c.name)}</h2>
          <button type="button" class="icon-btn" data-close aria-label="Chiudi">✕</button>
        </div>
        <div class="circuit-body">
          ${c.outline ? `<div class="circuit-track">${trackSvg(c.outline)}</div>` : ''}
          ${facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''}
          ${c.wiki ? `<p class="circuit-text" lang="${esc(c.wiki.lang)}">${esc(c.wiki.extract)}</p>
            <p><a class="wiki-link" href="${esc(c.wiki.url)}" target="_blank" rel="noopener">Leggi su Wikipedia${c.wiki.lang === 'en' ? ' (in inglese)' : ''}</a></p>` : ''}
          ${sources ? `<p class="circuit-sources">${sources}</p>` : ''}
        </div>`;
    },

    /* ---------------- Dettaglio sessione ---------------- */

    /** Intestazione della sessione; la classifica arriva dopo in #results */
    sessionShell(weekend, session, series, level = 2) {
      const h = level === 1 ? 'h1' : 'h2';
      return `
        <button type="button" class="back" data-back aria-label="${esc(`Indietro, torna a ${weekend.name}`)}"><span aria-hidden="true">‹</span> Indietro</button>
        <div class="detail-head">
          <p class="eyebrow">${seriesBadge(series)}<span>${esc(KIND_IT[session.kind] || '')}</span></p>
          <${h} id="detail-title" tabindex="-1">${esc(session.label)}</${h}>
          <p>${U.fmtLong(session.start)}${session.tbc ? '' : ' · ' + U.fmtTime(session.start)}</p>
        </div>
        <div id="results">${this.skeleton(8)}</div>`;
    },

    /** Classifica di una sessione; `advance` = quanti passano al turno dopo (Q1 → Q2) */
    /**
     * Classifica di una sessione.
     * @param o.rows      [{ pos, name, team, color, value, out, gapMs?, lapsBehind?, laps?, grid?, fastest?, q? }]
     * @param o.advance   quanti passano al turno dopo (Q1 -> Q2), per evidenziarli
     * @param o.gapMode   'first' (distacco dal primo) o 'prev' (da chi precede)
     * @param o.fastestLap, o.lapRecord  { name, time, lap?, year? }
     */
    results(o) {
      const { rows, source, caption, advance = 0, gapMode = 'first', fastestLap, lapRecord } = o;
      // Il selettore del distacco serve solo se ci sono distacchi numerici
      const hasGaps = rows.filter(r => r.gapMs != null).length > 2;
      const mode = hasGaps ? gapMode : 'first';

      const body = rows.map((r, i) => {
        const pos = Number(r.pos);
        const cls = advance ? (pos <= advance ? 'through' : '') : (pos <= 3 ? 'podium' : '');

        // Distacco da chi precede: differenza tra i distacchi dal primo (stesso giro)
        let value = r.value;
        const prev = rows[i - 1];
        if (mode === 'prev' && i > 0 && !r.out && r.gapMs != null && !r.lapsBehind && prev?.gapMs != null && !prev.lapsBehind && r.gapMs >= prev.gapMs) {
          value = '+' + ((r.gapMs - prev.gapMs) / 1000).toFixed(3);
        }

        // Posizioni guadagnate o perse rispetto alla griglia (solo dove c'è la griglia ufficiale)
        let delta = '';
        if (r.grid && pos > 0 && !r.out) {
          const d = r.grid - pos;
          delta = d > 0 ? `<small class="delta up" aria-hidden="true">▲${d}</small><span class="sr-only">, ${d} ${d === 1 ? 'posizione guadagnata' : 'posizioni guadagnate'}</span>`
            : d < 0 ? `<small class="delta down" aria-hidden="true">▼${-d}</small><span class="sr-only">, ${-d} ${d === -1 ? 'posizione persa' : 'posizioni perse'}</span>`
            : '';
        }

        const fast = r.fastest ? `<span class="tag-fast">Giro veloce</span>` : '';
        // Sotto la squadra: i turni precedenti delle qualifiche. Sotto il tempo: i giri fatti dai ritirati
        const qs = r.q?.length > 1 ? r.q.slice(0, -1).map((t, k) => `<span>Q${k + 1} ${esc(t)}</span>`).join(' ') : '';
        const sub = r.out && r.laps ? `dopo ${r.laps} ${r.laps === 1 ? 'giro' : 'giri'}` : '';

        return `
        <tr${cls ? ` class="${cls}"` : ''}>
          <td class="pos">${esc(r.pos)}${cls === 'through' ? '<span class="sr-only">, passa in Q2</span>' : ''}${delta}</td>
          <td class="who"${r.color ? ` style="--team:${esc(r.color)}"` : ''}><b>${esc(r.name)}</b>${fast}<small>${esc(U.shortTeam(r.team))}</small>${qs ? `<small class="q-times">${qs}</small>` : ''}</td>
          <td class="val${r.out ? ' out' : ''}">${esc(value)}${sub ? `<small class="val-sub">${sub}</small>` : ''}</td>
        </tr>`;
      }).join('');

      const note = advance ? `<p class="board-note"><span class="through-key" aria-hidden="true"></span>I primi ${advance} passano in Q2</p>` : '';
      const toggle = hasGaps ? `
        <div class="seg seg-sub gap-mode" role="group" aria-label="Distacco">
          ${this.seg([{ id: 'first', label: 'Dal primo' }, { id: 'prev', label: 'Da chi precede' }], mode, 'gap-mode')}
        </div>` : '';
      const lap = (l, label) => l ? `<p class="lap-note"><span>${label}</span> <b>${esc(l.name)}</b> ${esc(l.time)}${l.lap ? ` <span class="muted">· giro ${l.lap}</span>` : ''}${l.year ? ` <span class="muted">· ${l.year}</span>` : ''}</p>` : '';

      return `
        ${note}
        ${toggle}
        <div class="card">
          <table class="board">
            <caption class="sr-only">${esc(caption)}</caption>
            <thead><tr><th scope="col" class="pos">Pos.</th><th scope="col">Pilota</th><th scope="col" class="val">${mode === 'prev' ? 'Intervallo' : 'Tempo'}</th></tr></thead>
            <tbody>${body}</tbody>
          </table>
        </div>
        ${lap(fastestLap, 'Giro più veloce')}
        ${lap(lapRecord, 'Record della pista')}
        ${this.source(source)}`;
    },

    /* ---------------- Classifica mondiale ---------------- */

    standings({ series, season, tables, source, updatedAt, active, notices, champions = {} }) {
      const tabs = tables.length > 1
        ? `<div class="seg seg-sub standings-tabs" role="group" aria-label="Tipo di classifica">
             ${this.seg(tables.map(t => ({ id: t.id, label: t.label })), active, 'table')}
           </div>`
        : '';

      const sections = tables.map(t => {
        const lead = Number(t.rows[0]?.points) || 0;
        const body = t.rows.map((r, i) => {
          const gap = i > 0 ? lead - (Number(r.points) || 0) : 0;
          // Campione già matematico: riga in oro con la corona
          const champ = i === 0 && champions[t.id];
          const cls = [Number(r.pos) <= 3 ? 'podium' : '', champ ? 'champion' : ''].filter(Boolean).join(' ');
          return `
          <tr${cls ? ` class="${cls}"` : ''}>
            <td class="pos">${esc(r.pos)}</td>
            <td class="who"${r.color ? ` style="--team:${esc(r.color)}"` : ''}><b>${champ ? CROWN : ''}${esc(r.name)}${champ ? `<span class="sr-only">, campione del mondo ${esc(season)}</span>` : ''}</b>${champ ? `<span class="champ-label" aria-hidden="true">Campione del mondo</span>` : ''}${r.team ? `<small>${esc(U.shortTeam(r.team))}</small>` : ''}</td>
            <td class="pts">${U.points(r.points)}${gap > 0 ? `<small class="gap"><span aria-hidden="true">−</span><span class="sr-only">a </span>${U.points(gap)}<span class="sr-only"> punti dal primo</span></small>` : ''}</td>
          </tr>`;
        }).join('');
        return `
          <section aria-labelledby="t-${esc(t.id)}" class="${t.id !== active ? 'is-off' : ''}">
            <h2 id="t-${esc(t.id)}" class="group-head">${esc(t.label)}</h2>
            <div class="card">
              <table class="board">
                <thead><tr><th scope="col" class="pos">Pos.</th><th scope="col">Nome</th><th scope="col" class="pts">Punti</th></tr></thead>
                <tbody>${body || `<tr><td colspan="3">${this.message('Classifica non ancora disponibile')}</td></tr>`}</tbody>
              </table>
            </div>
            ${t.note ? `<p class="note">${esc(t.note)}</p>` : ''}
          </section>`;
      }).join('');

      return `
        <div class="page-head">
          <h1 id="page-title" tabindex="-1">Mondiale ${esc(series.fullName)}</h1>
          <p class="page-sub">${seriesBadge(series)}<span>Stagione ${esc(season)}</span></p>
        </div>
        ${this.notices(notices)}
        ${tabs}
        <div class="tables">${sections}</div>
        ${this.source(source, updatedAt)}`;
    },
  };
})();
