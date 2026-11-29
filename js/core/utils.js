/* ==========================================================
   Funzioni di utilità condivise da tutti i campionati:
   date, tempi sul giro, bandiere, nomi dei paesi.
   ========================================================== */

(function () {
  const { MIN, H, DAY, locale } = Paddock.config;

  // Nome paese (come arriva dalle API, in inglese) -> codice ISO a 2 lettere
  const COUNTRY_CODES = {
    'Australia': 'AU', 'China': 'CN', 'Japan': 'JP', 'Bahrain': 'BH', 'Saudi Arabia': 'SA',
    'USA': 'US', 'United States': 'US', 'Canada': 'CA', 'Monaco': 'MC', 'Spain': 'ES',
    'Austria': 'AT', 'UK': 'GB', 'United Kingdom': 'GB', 'Great Britain': 'GB', 'Belgium': 'BE',
    'Hungary': 'HU', 'Netherlands': 'NL', 'Italy': 'IT', 'Azerbaijan': 'AZ', 'Singapore': 'SG',
    'Mexico': 'MX', 'Brazil': 'BR', 'Qatar': 'QA', 'UAE': 'AE', 'United Arab Emirates': 'AE',
    'Portugal': 'PT', 'Turkey': 'TR', 'Germany': 'DE', 'France': 'FR', 'Argentina': 'AR',
    'Thailand': 'TH', 'Indonesia': 'ID', 'Malaysia': 'MY', 'India': 'IN', 'South Africa': 'ZA',
    'Korea': 'KR', 'Vietnam': 'VN', 'Russia': 'RU', 'Czech Republic': 'CZ', 'Czechia': 'CZ',
    'San Marino': 'SM', 'Kazakhstan': 'KZ',
  };

  // Bandiere disponibili in assets/flags (da flag-icons, licenza MIT)
  const FLAGS = new Set(('ae ar at au az be bh br ca cn cz de es fr gb hu id in it jp kr kz mc mx my nl ' +
    'pt qa sa sg sm th tr us vn za').split(' '));

  const regionNames = (() => {
    try { return new Intl.DisplayNames(['it'], { type: 'region' }); } catch (e) { return null; }
  })();

  Paddock.utils = {
    /** Protegge il testo prima di inserirlo nell'HTML */
    esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    },

    /** Paese (nome inglese, es. "Italy") -> { code, name (in italiano), flag (HTML) } */
    country(englishName) {
      return this.countryByCode(COUNTRY_CODES[englishName] || null, englishName);
    },

    /**
     * Codice ISO a 2 lettere (es. "IT") -> { code, name (in italiano), flag (HTML) }
     * La bandiera è un'immagine: le emoji delle bandiere su Windows appaiono come lettere.
     * È decorativa (alt vuoto): il nome del paese è sempre scritto accanto.
     */
    countryByCode(code, fallbackName = '') {
      const name = code && regionNames ? regionNames.of(code) : (fallbackName || code || '');
      const cc = (code || '').toLowerCase();
      const flag = FLAGS.has(cc)
        ? `<img class="flag" src="assets/flags/${cc}.svg" alt="" width="28" height="21" loading="lazy">`
        : `<span class="flag flag-code">${this.esc(code || '?')}</span>`;
      return { code, name, flag };
    },

    /** Data "2026-10-25" + ora "19:00:00Z" -> Date (ora sconosciuta = mezzogiorno UTC) */
    toDate(date, time) {
      return date ? new Date(date + 'T' + (time || '12:00:00Z')) : null;
    },

    fmtDay:  d => d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric' }),
    fmtTime: d => d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
    fmtLong: d => d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' }),
    fmtDayMonth: d => d.toLocaleDateString(locale, { day: 'numeric', month: 'long' }),

    /** "2027-03-05" -> Date a mezzanotte, ora locale (giorno di calendario, senza orario) */
    localDay(s) {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
      return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    },

    /** Inizio del weekend: la prima sessione, o il primo giorno se gli orari non ci sono ancora */
    weekendStart(w) {
      return w.sessions[0]?.start || this.localDay(w.dateStart);
    },

    /** Fine del weekend: la fine dell'ultima sessione, o la fine dell'ultimo giorno */
    weekendEnd(w) {
      if (w.sessions.length) return w.sessions[w.sessions.length - 1].end;
      const d = this.localDay(w.dateEnd || w.dateStart);
      return d ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) : null;
    },

    /** Date del weekend: "24–26 ottobre", "31 ottobre – 2 novembre" */
    dateRange(w) {
      const a = this.weekendStart(w);
      const b = w.sessions.length ? w.sessions[w.sessions.length - 1].start : this.localDay(w.dateEnd || w.dateStart);
      if (!a || !b) return '';
      const month = d => d.toLocaleDateString(locale, { month: 'long' });
      if (a.toDateString() === b.toDateString()) return this.fmtDayMonth(a);
      if (a.getMonth() === b.getMonth()) return `${a.getDate()}–${b.getDate()} ${month(b)}`;
      return `${this.fmtDayMonth(a)} – ${this.fmtDayMonth(b)}`;
    },

    /** "alle 10:09" se è oggi, altrimenti "il 28 novembre alle 20:56" */
    fmtWhen(d) {
      return d.toDateString() === new Date().toDateString()
        ? `alle ${this.fmtTime(d)}`
        : `il ${this.fmtDayMonth(d)} alle ${this.fmtTime(d)}`;
    },

    /** Durata passata: "40 minuti", "5 ore", "3 giorni" */
    ago(ms) {
      if (ms < H) return `${Math.max(1, Math.round(ms / MIN))} minuti`;
      if (ms < 2 * DAY) { const h = Math.round(ms / H); return h === 1 ? 'un\'ora' : `${h} ore`; }
      return `${Math.round(ms / DAY)} giorni`;
    },

    /** Millisecondi -> "tra 2g 4h", "tra 3h 10m", "tra 12m" */
    until(ms) {
      ms = Math.max(0, ms);
      const d = Math.floor(ms / DAY), h = Math.floor((ms % DAY) / H), m = Math.floor((ms % H) / MIN);
      if (d > 0) return `tra ${d}g ${h}h`;
      if (h > 0) return `tra ${h}h ${m}m`;
      return `tra ${m}m`;
    },

    /** Secondi -> "1:23.456" (tempo sul giro) */
    lapTime(sec) {
      if (sec == null || isNaN(sec)) return '';
      const m = Math.floor(sec / 60), s = sec - m * 60;
      return m ? `${m}:${s.toFixed(3).padStart(6, '0')}` : s.toFixed(3);
    },

    /** Secondi -> "1:32:10.123" (tempo totale di gara) */
    totalTime(sec) {
      if (sec == null || isNaN(sec)) return '';
      const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec - h * 3600 - m * 60;
      return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + ':' + s.toFixed(3).padStart(6, '0');
    },

    /** 265.5 -> "265,5" */
    points(n) {
      return Number(n || 0).toLocaleString(locale, { maximumFractionDigits: 1 });
    },

    /**
     * Nome della squadra senza le parole che non aiutano a riconoscerla, in fondo al nome:
     * "SuperFile Trackhouse MotoGP Team" -> "SuperFile Trackhouse", "Aprilia Racing" -> "Aprilia".
     * Su telefono i nomi interi venivano tagliati a metà.
     */
    shortTeam(name) {
      const words = String(name || '').trim().split(/\s+/);
      while (words.length > 1 && /^(team|racing|motogp|moto2|moto3|worldsbk)$/i.test(words[words.length - 1])) words.pop();
      return words.join(' ');
    },

    /** "VERSTAPPEN" -> "Verstappen" */
    titleCase(s) {
      return (s || '').toLowerCase().replace(/(^|[\s-])\S/g, c => c.toUpperCase());
    },

    /** Codice meteo WMO (Open-Meteo) -> { kind (per l'icona), label in italiano } */
    weather(code) {
      const c = Number(code);
      if (c === 0) return { kind: 'sun', label: 'Sereno' };
      if (c <= 2) return { kind: 'partly', label: 'Poco nuvoloso' };
      if (c === 3) return { kind: 'cloud', label: 'Nuvoloso' };
      if (c === 45 || c === 48) return { kind: 'fog', label: 'Nebbia' };
      if (c >= 51 && c <= 57) return { kind: 'rain', label: 'Pioviggine' };
      if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return { kind: 'rain', label: 'Pioggia' };
      if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { kind: 'snow', label: 'Neve' };
      if (c >= 95) return { kind: 'storm', label: 'Temporale' };
      return { kind: 'cloud', label: 'Nuvoloso' };
    },

    /** Stato di una sessione rispetto all'ora attuale */
    sessionStatus(session, now = new Date()) {
      if (now >= session.end) return 'done';
      if (now >= session.start) return 'live';
      return 'next';
    },
  };
})();
