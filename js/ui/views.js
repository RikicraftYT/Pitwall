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

  /** Icone meteo semplici, nel colore del testo (decorative: accanto c'è sempre la descrizione) */
  const WX = {
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    partly: '<path d="M8 3v1M3.5 5.5l.7.7M2 10h1M12.5 5.5l-.7.7"/><path d="M5.3 11.5A3.5 3.5 0 1 1 11 7.6"/><path d="M8 20h9a4 4 0 0 0 .5-8 5.5 5.5 0 0 0-10.6 1.5A3.3 3.3 0 0 0 8 20z"/>',
    cloud: '<path d="M7 19h10a4.5 4.5 0 0 0 .5-9 6 6 0 0 0-11.5 1.8A3.6 3.6 0 0 0 7 19z"/>',
    fog: '<path d="M4 9h16M3 13h18M5 17h14"/>',
    rain: '<path d="M7 15h10a4 4 0 0 0 .5-8 5.5 5.5 0 0 0-10.6 1.5A3.3 3.3 0 0 0 7 15z"/><path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/>',
    snow: '<path d="M7 15h10a4 4 0 0 0 .5-8 5.5 5.5 0 0 0-10.6 1.5A3.3 3.3 0 0 0 7 15z"/><path d="M8 19h.01M12 21h.01M16 19h.01"/>',
    storm: '<path d="M7 15h10a4 4 0 0 0 .5-8 5.5 5.5 0 0 0-10.6 1.5A3.3 3.3 0 0 0 7 15z"/><path d="M12 15l-2 4h4l-2 4"/>',
  };
  const wxIcon = kind => `<svg class="wx-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${WX[kind] || WX.cloud}</svg>`;
  const deg = t => `${Math.round(t)}°`;

  /* Colori del grafico: contrasto con lo sfondo e distanza tra due colori */
  const rgbOf = hex => { const h = String(hex).replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) || 0); };
  const hexOf = rgb => '#' + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const lum = rgb => { const c = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  /** Schiarisce (su sfondo scuro) o scurisce (su sfondo chiaro) un colore finché si legge: contrasto almeno 3:1 */
  function readableOn(hex, surface) {
    let c = rgbOf(hex);
    const toward = lum(surface) < 0.2 ? [255, 255, 255] : [0, 0, 0];
    for (let k = 0; k < 12 && contrast(c, surface) < 3; k++) c = c.map((v, i) => v + (toward[i] - v) * 0.12);
    return hexOf(c);
  }
  const colorDistance = (a, b) => { const [p, q] = [rgbOf(a), rgbOf(b)]; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };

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

    /**
     * Freschezza dei dati, una dicitura sola in tutta l'app:
     * "Aggiornato alle 15:56 · MotoGP.com", "Aggiornato il 28 novembre alle 20:56", "Fonte: OpenF1".
     */
    fresh(at, source) {
      if (!at && !source) return '';
      const parts = [];
      if (at) parts.push(`Aggiornato ${U.fmtWhen(at)}`);
      if (source) parts.push(at ? esc(source) : `Fonte: ${esc(source)}`);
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
        // Sessione conclusa: il vincitore se è una gara, altrimenti il paese del weekend
        const win = done ? (it.weekend.winners || []).find(x => x.label === s.label) : null;
        const sub = `${it.weekend.country || it.weekend.name}${win ? ` · vince ${win.name}` : ''}`;
        const when = live ? 'in corso' : `${U.fmtLong(s.start)}, ore ${U.fmtTime(s.start)}${done ? ', conclusa' : ''}`;
        return `<li>
          <a class="up-row${s.kind === 'race' ? ' is-race' : ''}${live ? ' live' : ''}${done ? ' done' : ''}" href="${esc(it.href)}" data-nav
            aria-label="${esc(`${it.series.fullName}, ${s.label}, ${it.weekend.name}, ${when}${win ? ', vince ' + win.name : ''}`)}">
            <span class="time" aria-hidden="true">${live ? 'Live' : s.tbc ? 'da def.' : U.fmtTime(s.start)}</span>
            <span class="up-main" aria-hidden="true">
              <span class="up-title">${seriesBadge(it.series)}<span class="name">${esc(s.label)}</span></span>
              <span class="up-sub">${esc(sub)}</span>
            </span>
            <span class="chev" aria-hidden="true">›</span>
          </a>
        </li>`;
      };

      // Un solo riquadro "adesso": le sessioni in corso, altrimenti la prossima gara
      let now_ = '';
      if (o.live.length) {
        now_ = `
          <section class="now live" aria-labelledby="now-title">
            <h2 class="now-k" id="now-title"><span aria-hidden="true">● </span>In corso ora</h2>
            ${o.live.map(it => `
              <a class="now-link" href="${esc(it.href)}" data-nav>
                <span class="now-row">${seriesBadge(it.series)}<b class="now-t">${esc(it.session.label)}</b></span>
                <span class="now-row"><span class="feat-flag" aria-hidden="true">${it.weekend.flag}</span><span>${esc(it.weekend.name)}</span></span>
                <span class="now-sub">Iniziata alle ${U.fmtTime(it.session.start)}</span>
              </a>`).join('')}
          </section>`;
      } else if (o.featured) {
        const f = o.featured;
        now_ = `
          <section class="now" style="--bar:var(--c, var(--line));${seriesVars(f.series.theme)}" aria-labelledby="now-title">
            <h2 class="now-k" id="now-title">Prossima gara</h2>
            <a class="now-link" href="${esc(f.href)}" data-nav
              aria-label="${esc(`${f.series.fullName}, ${f.session.label}, ${f.weekend.name}, ${U.fmtLong(f.session.start)}${f.session.tbc ? '' : ', ore ' + U.fmtTime(f.session.start)}`)}">
              <span class="now-row" aria-hidden="true">${seriesBadge(f.series)}<b class="now-t">${esc(f.session.label)}</b></span>
              <span class="now-row" aria-hidden="true"><span class="feat-flag">${f.weekend.flag}</span><span>${esc(f.weekend.name)}</span></span>
              <span class="now-sub" aria-hidden="true">${esc(U.fmtLong(f.session.start))}${f.session.tbc ? '' : ' · ore ' + U.fmtTime(f.session.start)}</span>
              <span class="now-big" data-until="${f.session.start.getTime()}">${esc(U.until(f.session.start - now))}</span>
            </a>
          </section>`;
      }

      const days = byDay(o.items, it => it.session.start).map((d, i) => `
        <section class="group" aria-labelledby="up-d${i}">
          <h2 class="group-head" id="up-d${i}">${esc(dayLabel(d.date, now))}</h2>
          <ul class="list card">${d.items.map(row).join('')}</ul>
        </section>`).join('');

      const empty = !o.live.length && !o.items.length
        ? `<div class="card">${this.message('Nessuna sessione questa settimana', o.later.length ? 'Ecco quando si riparte.' : '')}</div>`
        : '';

      // Più avanti: data a sinistra, come le righe dei giorni
      const later = o.later.length ? `
        <section class="group" aria-labelledby="up-later">
          <h2 class="group-head" id="up-later">Più avanti</h2>
          <ul class="list card">${o.later.map(l => {
            const inner = `
              <span class="time" aria-hidden="true">${esc(l.date)}</span>
              <span class="up-main"><span class="up-title">${seriesBadge(l.series)}<span class="name">${esc(l.title)}</span></span><span class="up-sub">${esc(l.sub)}</span></span>
              ${l.href ? '<span class="chev" aria-hidden="true">›</span>' : ''}`;
            return `<li>${l.href ? `<a class="up-row" href="${esc(l.href)}" data-nav>${inner}</a>` : `<div class="up-row">${inner}</div>`}</li>`;
          }).join('')}
          </ul>
        </section>` : '';

      const failed = o.failed.length
        ? `<p class="filter-note"><span>${esc(o.failed.map(s => s.name).join(', '))} non ${o.failed.length === 1 ? 'disponibile' : 'disponibili'}</span>
           <button type="button" class="link-btn" data-retry>Riprova</button></p>`
        : '';

      // Telefono: tutto in colonna. Computer: a sinistra "adesso" e "Più avanti", a destra i giorni
      return `
        <div class="page-head">
          <h1 id="page-title" tabindex="-1">Prossimi</h1>
          <p>${esc(fmtDayHead(now))}</p>
        </div>
        ${this.notices(o.notices)}
        <div class="up-layout">
          ${now_ ? `<div class="up-feat-area">${now_}</div>` : ''}
          <div class="up-week"><div class="up-grid">${days}${empty}${failed}</div></div>
          ${later ? `<div class="up-later-area">${later}</div>` : ''}
        </div>
        ${this.fresh(o.freshAt)}`;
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
          <a class="${cls}" href="${esc(o.sessionHref(s))}" data-nav data-session="${i}"
            ${o.selected === i ? 'aria-current="true"' : ''}
            ${isNext ? `data-aria-until="${s.start.getTime()}" data-aria-tpl="${esc(label)}"` : ''}
            aria-label="${esc(label.replace('{t}', badge))}">
            <span class="time" aria-hidden="true">${s.tbc ? 'da def.' : U.fmtTime(s.start)}</span>
            <span class="name" aria-hidden="true">${esc(s.label)}${st !== 'done' ? `<small class="wx" data-wx="${s.start.getTime()}"></small>` : ''}</span>
            ${badge ? `<span class="badge" aria-hidden="true"${until}>${esc(badge)}</span>` : ''}
            <span class="chev" aria-hidden="true">›</span>
          </a>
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

      // Un solo riquadro "adesso": sessione in corso, prossima sessione o weekend concluso
      const liveIdx = o.isCurrent ? w.sessions.findIndex(s => U.sessionStatus(s, now) === 'live') : -1;
      const f = liveIdx !== -1 ? w.sessions[liveIdx] : nextIdx !== -1 ? w.sessions[nextIdx] : null;
      const over = w.sessions.length && w.sessions.every(s => s.end <= now);
      let nowCard = '';
      if (f && liveIdx !== -1) {
        nowCard = `<section class="now live" aria-label="In corso ora">
          <h2 class="now-k"><span aria-hidden="true">● </span>In corso ora</h2>
          <span class="now-main"><b class="now-t">${esc(f.label)}</b><span class="now-sub">iniziata alle ${U.fmtTime(f.start)}</span></span>
        </section>`;
      } else if (f) {
        nowCard = `<section class="now" aria-label="Prossima sessione">
          <h2 class="now-k">Prossima sessione</h2>
          <span class="now-main"><b class="now-t">${esc(f.label)}</b><span class="now-count" data-until="${f.start.getTime()}">${esc(U.until(f.start - now))}</span></span>
          <span class="now-sub">${esc(U.fmtLong(f.start))}${f.tbc ? '' : ' · ore ' + U.fmtTime(f.start)}</span>
        </section>`;
      } else if (over && w.winners?.length) {
        const one = w.winners.length === 1;
        nowCard = `<section class="now" aria-label="Weekend concluso">
          <h2 class="now-k">Weekend concluso</h2>
          ${one
            ? `<span class="now-main"><b class="now-t">${esc(w.winners[0].name)}</b><span class="now-sub">vince la gara</span></span>`
            : w.winners.map(x => `<span class="now-main"><b class="now-t">${esc(x.name)}</b><span class="now-sub">vince ${esc(x.label.toLowerCase())}</span></span>`).join('')}
        </section>`;
      }

      return `
        ${this.notices(o.notices)}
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
            ${w.circuit ? (o.circuitHref
              ? `<p><a class="circuit-link" href="${esc(o.circuitHref)}" data-nav>${esc(w.circuit)}<span aria-hidden="true"> ›</span><span class="sr-only">, apri la scheda del circuito</span></a></p>`
              : `<p>${esc(w.circuit)}</p>`) : ''}
          </div>
          ${o.circuit?.outline && o.circuitHref ? `<a class="hero-track" href="${esc(o.circuitHref)}" data-nav aria-hidden="true" tabindex="-1">${trackSvg(o.circuit.outline)}</a>` : ''}
        </section>
        ${nowCard}
        <div class="wx-days" data-weather-days hidden></div>
        ${list}
        ${note}
        ${o.seasonLink ? this.seasonLink(o.seasonLink) : ''}
        ${this.fresh(o.freshAt, o.source)}`;
    },

    /** Riga sottile in fondo a Gare: stagione conclusa, rimando al Mondiale */
    seasonLink(l) {
      return `<a class="link-row" href="${esc(l.href)}" data-nav>
        <span>Stagione ${esc(l.season)} conclusa${l.champion ? ` · <span class="muted">campione ${esc(l.champion)}</span>` : ''}</span>
        <span class="link-row-go">Mondiale <span aria-hidden="true">›</span></span>
      </a>`;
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

    /* ---------------- Mondiale: titolo, andamento, pilota ---------------- */


    /**
     * Grafico dell'andamento: punti progressivi dei primi 4, gara per gara.
     * Si disegna dopo che la pagina è a schermo, alla larghezza vera del riquadro.
     * - Colori delle squadre, schiariti o scuriti quanto basta per leggersi sullo sfondo;
     *   due compagni di squadra (colori uguali o quasi) si distinguono con la linea tratteggiata.
     * - Passando sopra (o toccando): linea verticale e punti sul round; i valori compaiono
     *   nel pannello sotto il grafico, che non copre mai le linee. Senza puntare: l'ultimo round.
     * @param rounds    i round corsi [{ round, id, name }]
     * @param entries   piloti, squadre o costruttori [{ name, color, cum }]
     * @param rows      i primi della classifica [{ name, color }]
     * @param roundName i -> nome breve del round (es. "Spagna")
     * @param people    true per i piloti (in fondo alle linee il cognome), false per squadre e costruttori
     */
    drawProgress(el, rounds, entries, rows, roundName = i => rounds[i].name, people = true) {
      const progress = { rounds };
      const W = Math.round(el.clientWidth);
      if (!W) return;
      const series = rows.map(r => {
        const p = entries.find(x => x.name === r.name);
        return p ? { ...p, color: r.color || p.color } : null;
      }).filter(Boolean).slice(0, 4);
      const n = progress.rounds.length;
      if (n < 2 || series.length < 2) { el.closest('.progress').hidden = true; return; }

      // Colori leggibili sullo sfondo del riquadro (contrasto almeno 3:1)
      const surface = (getComputedStyle(el.closest('.card') || el).backgroundColor.match(/\d+/g) || [255, 255, 255]).slice(0, 3).map(Number);
      series.forEach(s => { s.stroke = readableOn(s.color || '#888888', surface); });
      // Stesso colore (o quasi) di uno già usato: linea tratteggiata
      series.forEach((s, k) => { s.dashed = series.slice(0, k).some(o => colorDistance(o.stroke, s.stroke) < 60); });

      // In fondo alle linee: cognome del pilota, o nome breve della squadra
      const surname = s => people ? s.name.split(' ').slice(-1)[0] : U.shortTeam(s.name);
      // Etichette in fondo alle linee: per le squadre (nomi lunghi) solo se c'è spazio,
      // altrimenti bastano il pannello sotto il grafico, il colore e il tratteggio
      const ends_ = people || W >= 560;
      const H = 200, m = { t: 10, r: ends_ ? Math.max(56, Math.max(...series.map(s => surname(s).length)) * 7 + 18) : 12, b: 24, l: 34 };
      const top = Math.max(...series.flatMap(s => s.cum));
      const step = [10, 20, 25, 50, 100, 200, 250].find(v => top / v <= 5) || 500;
      const maxY = Math.max(step, Math.ceil(top / step) * step);
      const x = i => m.l + i * (W - m.l - m.r) / (n - 1);
      const y = v => m.t + (1 - v / maxY) * (H - m.t - m.b);
      const dash = s => s.dashed ? ' stroke-dasharray="6 4"' : '';

      const grid = [];
      for (let v = 0; v <= maxY; v += step) {
        grid.push(`<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`);
      }
      const every = Math.ceil(n / 6);
      const xs = progress.rounds.map((r, i) => ((i % every === 0 && n - 1 - i >= every / 2) || i === n - 1)
        ? `<text class="axis" x="${x(i)}" y="${H - 6}" text-anchor="middle">${r.round}</text>` : '').join('');
      const lines = series.map(s =>
        `<path class="line" stroke="${s.stroke}"${dash(s)} d="M${s.cum.map((v, i) => `${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('L')}"/>`).join('');

      // Cognomi in fondo alle linee, distanziati perché non si sovrappongano
      const ends = series.map(s => ({ s, y: y(s.cum[n - 1]) })).sort((a, b) => a.y - b.y);
      for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 14);
      const labels = ends_ ? ends.map(e => `<text class="end" x="${W - m.r + 8}" y="${e.y + 4}">${esc(surname(e.s))}</text>`).join('') : '';

      const swatch = s => `<svg class="ro-swatch" viewBox="0 0 22 8" aria-hidden="true"><line x1="1" y1="4" x2="21" y2="4" stroke="${s.stroke}" stroke-width="3" stroke-linecap="round"${s.dashed ? ' stroke-dasharray="5 4"' : ''}/></svg>`;

      el.innerHTML = `
        <svg width="${W}" height="${H}" role="img" aria-label="${esc('Punti dopo ogni round: ' + series.map(s => `${s.name} ${U.points(s.cum[n - 1])}`).join(', '))}">
          ${grid.join('')}${xs}
          <line class="cross" y1="${m.t}" y2="${H - m.b}" hidden/>
          ${lines}${labels}
          ${series.map(s => `<circle class="hover-dot" r="4.5" fill="${s.stroke}" hidden/>`).join('')}
          <rect class="hit" x="${m.l}" y="0" width="${W - m.l - m.r + 6}" height="${H}"/>
        </svg>
        <div class="readout">
          <p class="ro-head"></p>
          <ul class="ro-list">${series.map(s => `<li>${swatch(s)}<span class="ro-name">${esc(s.name)}</span><b class="ro-val"></b></li>`).join('')}</ul>
        </div>`;

      const svg = el.querySelector('svg'), cross = el.querySelector('.cross');
      const dots = [...el.querySelectorAll('.hover-dot')];
      const head = el.querySelector('.ro-head'), vals = [...el.querySelectorAll('.ro-val')];
      const show = (i, pointing) => {
        head.innerHTML = `<b>Dopo il round ${progress.rounds[i].round}</b> · ${esc(roundName(i))}`;
        vals.forEach((v, k) => { v.textContent = U.points(series[k].cum[i]); });
        // Negli SVG "hidden" è solo un attributo (non una proprietà come negli elementi HTML)
        const vis = (node, on) => (on ? node.removeAttribute('hidden') : node.setAttribute('hidden', ''));
        vis(cross, pointing);
        dots.forEach(d => vis(d, pointing));
        if (pointing) {
          cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i));
          dots.forEach((d, k) => { d.setAttribute('cx', x(i)); d.setAttribute('cy', y(series[k].cum[i])); });
        }
      };
      const at = ev => {
        const r = svg.getBoundingClientRect();
        return Math.max(0, Math.min(n - 1, Math.round((ev.clientX - r.left - m.l) / ((W - m.l - m.r) / (n - 1)))));
      };
      svg.addEventListener('pointermove', ev => show(at(ev), true));
      svg.addEventListener('pointerdown', ev => show(at(ev), true));
      svg.addEventListener('pointerleave', () => show(n - 1, false));
      show(n - 1, false);
    },

    /* ---------------- Meteo ---------------- */

    /** Giorni del weekend: icona, massima/minima, probabilità di pioggia */
    weatherDays(days) {
      const name = d => new Date(d + 'T12:00:00Z').toLocaleDateString(Paddock.config.locale, { weekday: 'short', timeZone: 'UTC' });
      return `
        <p class="wx-head"><span>Meteo previsto</span><span class="wx-src">Open-Meteo</span></p>
        <ul class="wx-list">${days.map(({ date, w }) => {
          const info = U.weather(w.code);
          return `<li aria-label="${esc(`${name(date)}: ${info.label}, massima ${deg(w.max)}, minima ${deg(w.min)}, pioggia ${w.rain ?? 0}%`)}">
            <span class="wx-day" aria-hidden="true">${esc(name(date))}</span>
            ${wxIcon(info.kind)}
            <span class="wx-temp" aria-hidden="true"><b>${deg(w.max)}</b> ${deg(w.min)}</span>
            <span class="wx-rain${w.rain >= 50 ? ' wet' : ''}" aria-hidden="true">${w.rain ?? 0}%</span>
          </li>`;
        }).join('')}</ul>`;
    },

    /** Meteo all'ora di una sessione: "☁ 18° · pioggia 30%" */
    weatherAt(h) {
      const info = U.weather(h.code);
      return `${wxIcon(info.kind)}<span>${deg(h.temp)}${h.rain >= 20 ? ` · pioggia ${h.rain}%` : ''}</span><span class="sr-only">, meteo previsto: ${esc(info.label)}, ${deg(h.temp)}, pioggia ${h.rain}%</span>`;
    },

    /* ---------------- Scheda del circuito ---------------- */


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
        ${this.fresh(null, source)}`;
    },

    /* ---------------- Classifica mondiale ---------------- */

    /**
     * Mondiale: una classifica per volta (schede Piloti / Squadre / Costruttori).
     * @param o.table     la classifica aperta { id, label, note?, rows }
     * @param o.summary   in cima: { kind: 'champion', name, points, sub } o { kind: 'race', list, points, what }
     * @param o.progress  andamento gara per gara (solo per la prima classifica: grafico, vittorie e podi)
     * @param o.riderHref nome -> indirizzo della pagina del pilota (solo prima classifica)
     */
    standings(o) {
      const { series, season, over, tables, table: t, notices, champion, progress, showAll } = o;
      const tabs = tables.length > 1
        ? `<div class="seg seg-sub standings-tabs" role="group" aria-label="Tipo di classifica">
             ${this.seg(tables.map(x => ({ id: x.id, label: x.label })), t.id, 'table')}
           </div>`
        : '';

      const stats = new Map((progress?.riders || []).map(r => [r.name, r]));
      const lead = Number(t.rows[0]?.points) || 0;
      const LIMIT = 10;
      const rows = showAll ? t.rows : t.rows.slice(0, LIMIT);
      const hasStats = !!o.riderHref && stats.size > 0;

      const body = rows.map((r, i) => {
        const gap = i > 0 ? lead - (Number(r.points) || 0) : 0;
        const champ = i === 0 && champion;
        const cls = [Number(r.pos) <= 3 ? 'podium' : '', champ ? 'champion' : ''].filter(Boolean).join(' ');
        const p = hasStats ? stats.get(r.name) : null;
        const href = p ? o.riderHref(r.name) : null;
        const nameHtml = `${champ ? CROWN : ''}${esc(r.name)}${champ ? `<span class="sr-only">, campione del mondo ${esc(season)}</span>` : ''}`;
        return `
          <tr${cls ? ` class="${cls}"` : ''}>
            <td class="pos">${esc(r.pos)}</td>
            <td class="who"${r.color ? ` style="--team:${esc(r.color)}"` : ''}>${href ? `<a class="rider-link" href="${esc(href)}" data-nav><b>${nameHtml}</b></a>` : `<b>${nameHtml}</b>`}${r.team ? `<small>${esc(U.shortTeam(r.team))}</small>` : ''}</td>
            ${hasStats ? `<td class="vp">${p ? `${p.wins}<small>V</small> ${p.podiums}<small>P</small>` : ''}</td>` : ''}
            <td class="pts">${U.points(r.points)}${gap > 0 ? `<small class="gap"><span aria-hidden="true">−</span><span class="sr-only">a </span>${U.points(gap)}<span class="sr-only"> punti dal primo</span></small>` : ''}</td>
          </tr>`;
      }).join('');

      const more = t.rows.length > LIMIT
        ? `<button type="button" class="show-all" data-show-all>${showAll ? 'Mostra solo i primi 10' : `Mostra tutti (${t.rows.length})`}</button>` : '';

      const tableHtml = `
        <div class="card">
          <table class="board">
            <caption class="sr-only">Classifica ${esc(t.label)}</caption>
            <thead><tr><th scope="col" class="pos">Pos.</th><th scope="col">Nome</th>${hasStats ? '<th scope="col" class="vp"><abbr title="Vittorie e podi">V · P</abbr></th>' : ''}<th scope="col" class="pts">Punti</th></tr></thead>
            <tbody>${body || `<tr><td colspan="3">${this.message('Classifica non ancora disponibile')}</td></tr>`}</tbody>
          </table>
          ${more}
        </div>
        ${t.note ? `<p class="note">${esc(t.note)}</p>` : ''}`;

      const chart = o.chart ? `
        <figure class="card progress" aria-label="Andamento dei punti dei primi quattro, gara per gara">
          <div class="progress-chart" data-chart="${esc(t.id)}"></div>
        </figure>` : o.chartError ? `
        <div class="card">${this.message('Andamento non disponibile', 'Il servizio dei dati non ha risposto. Tocca Aggiorna in alto per riprovare.')}</div>` : '';

      return `
        <div class="page-head">
          <h1 id="page-title" tabindex="-1">Mondiale ${esc(series.fullName)}</h1>
          <p>Stagione ${esc(season)}${over ? ' · conclusa' : ''}</p>
        </div>
        ${this.notices(notices)}
        ${o.summary ? this.standingsSummary(o.summary) : ''}
        ${tabs}
        ${chart
          ? `<div class="mond-grid"><section class="mond-side" aria-labelledby="h-chart"><h2 class="sec" id="h-chart">Andamento</h2>${chart}</section>
               <section aria-labelledby="h-table"><h2 class="sec" id="h-table">Classifica</h2>${tableHtml}</section></div>`
          : tableHtml}
        ${this.fresh(o.freshAt, o.source)}`;
    },

    /** In cima al Mondiale: il campione (o chi è ancora in corsa per il titolo) della classifica aperta */
    standingsSummary(s) {
      if (s.kind === 'champion') {
        return `<section class="now gold" aria-label="${esc(s.title)}">
          <h2 class="now-k">${esc(s.title)}</h2>
          <span class="now-main"><b class="now-t now-crown">${CROWN}${esc(s.name)}</b><span class="now-pts">${U.points(s.points)}</span></span>
          ${s.sub ? `<span class="now-sub">${esc(s.sub)}</span>` : ''}
        </section>`;
      }
      const last = n => esc(String(n).split(' ').slice(-1)[0]);
      return `<section class="now" aria-label="In corsa per il titolo">
        <h2 class="now-k">In corsa per il titolo</h2>
        <span class="tr-list"><span><b>${last(s.leader.name)}</b> <span class="muted">${U.points(s.leader.points)} punti</span></span>${s.list.map(x => `<span><b>${last(x.name)}</b> <span class="muted">a −${U.points(x.behind)}</span></span>`).join('')}</span>
        <span class="now-sub">Restano ${U.points(s.points)} punti in palio: ${esc(s.what)}.</span>
      </section>`;
    },

    /* ---------------- Pagine di dettaglio: circuito e pilota ---------------- */

    /** Intestazione delle pagine di dettaglio: Indietro e titolo */
    detailHead(title, eyebrow = '') {
      return `
        <button type="button" class="back" data-back><span aria-hidden="true">‹</span> Indietro</button>
        <div class="detail-head">
          ${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}
          <h1 id="detail-title" tabindex="-1">${esc(title)}</h1>
        </div>`;
    },

    circuitPage(c, weekend, series) {
      const f = c.facts || {};
      const corners = f.cornersLeft != null && f.cornersRight != null
        ? `${f.cornersLeft + f.cornersRight} <small>(${f.cornersLeft} a sinistra, ${f.cornersRight} a destra)</small>` : null;
      const facts = [
        ['Lunghezza', f.length ? km(f.length) : null],
        ['Curve', corners],
        ['Rettilineo più lungo', f.longestStraight ? meters(f.longestStraight) : null],
        ['Larghezza', f.width ? meters(f.width) : null],
      ].filter(([, v]) => v != null && v !== '');
      const sources = [
        c.outline ? `Tracciato: ${c.outline.source === 'openstreetmap' ? '© OpenStreetMap contributors' : 'f1-circuits'}` : '',
        facts.length ? `Dati: ${esc(f.source || '')}` : '',
        c.wiki ? 'Testo: Wikipedia, licenza CC BY-SA' : '',
      ].filter(Boolean).join(' · ');

      return `
        ${this.detailHead(c.name, `${seriesBadge(series)}<span>${esc(weekend.name)}</span>`)}
        <div class="circuit-page">
          ${c.outline ? `<div class="circuit-track">${trackSvg(c.outline)}</div>` : ''}
          <div>
            ${facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''}
            ${c.wiki ? `<p class="circuit-text" lang="${esc(c.wiki.lang)}">${esc(c.wiki.extract)}</p>
              <p><a class="wiki-link" href="${esc(c.wiki.url)}" target="_blank" rel="noopener">Leggi su Wikipedia${c.wiki.lang === 'en' ? ' (in inglese)' : ''}</a></p>` : ''}
            ${sources ? `<p class="circuit-sources">${sources}</p>` : ''}
          </div>
        </div>`;
    },

    /** Pagina del pilota: numeri della stagione e risultati gara per gara */
    riderPage(p, row, rounds, weekendOf, series) {
      const cell = r => r.p == null ? '<span class="muted">–</span>' : r.p === 'R' ? '<span class="muted">Rit.</span>' : r.p <= 3 ? `<b>${r.p}°</b>` : `${r.p}°`;
      const list = rounds.map((rd, i) => {
        const res = p.res[i] || [];
        const w = weekendOf(rd.id);
        return `<li>
          <span class="rs-flag" aria-hidden="true">${w?.flag || ''}</span>
          <span class="rs-name">${esc(w?.country || rd.name)}</span>
          <span class="rs-res">${res.map(r => `<span><small>${esc(r.l)}</small> ${cell(r)}</span>`).join('')}</span>
          <span class="rs-pts">${U.points(p.cum[i])}</span>
        </li>`;
      }).reverse().join('');
      return `
        ${this.detailHead(p.name, `${seriesBadge(series)}<span>${esc(U.shortTeam(row?.team || p.team))}</span>`)}
        <dl class="facts facts-4 card-facts">
          <div><dt>Posizione</dt><dd>${esc(row?.pos ?? '–')}°</dd></div>
          <div><dt>Punti</dt><dd>${U.points(row?.points ?? p.points)}</dd></div>
          <div><dt>Vittorie</dt><dd>${p.wins}</dd></div>
          <div><dt>Podi</dt><dd>${p.podiums}</dd></div>
        </dl>
        <h2 class="sec">Gara per gara</h2>
        <div class="card rider-card"><ol class="rider-rounds" reversed>${list}</ol></div>
        <p class="source">Ultimo round in alto · a destra i punti in classifica dopo il round</p>`;
    },
  };
})();
