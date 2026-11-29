/* ==========================================================
   Client Open-Meteo (https://open-meteo.com): previsioni meteo
   gratuite, senza chiave, per uso non commerciale. Dati con
   licenza CC BY 4.0, citati nell'app.
   Si usano solo le previsioni dei weekend vicini (7 giorni):
   più in là sono poco affidabili.
   ========================================================== */

(function () {
  const { getJSON } = Paddock.cache;
  const { H } = Paddock.config;
  const BASE = 'https://api.open-meteo.com/v1/forecast';

  Paddock.api.weather = {
    /**
     * Previsioni per un punto: giorni (data locale del circuito) e ore (in UTC).
     * @returns { days: Map 'AAAA-MM-GG' -> { code, max, min, rain }, at(ms) -> { temp, rain, code } | null }
     */
    async forecast(lat, lng) {
      const url = `${BASE}?latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}` +
        '&hourly=temperature_2m,precipitation_probability,weather_code' +
        '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
        '&timezone=auto&forecast_days=10';
      const d = await getJSON(url, H);
      const offset = (d.utc_offset_seconds || 0) * 1000;

      const days = new Map();
      (d.daily?.time || []).forEach((t, i) => days.set(t, {
        code: d.daily.weather_code[i],
        max: d.daily.temperature_2m_max[i],
        min: d.daily.temperature_2m_min[i],
        rain: d.daily.precipitation_probability_max[i],
      }));

      // Ore: Open-Meteo le dà nell'ora locale del circuito, qui si portano in UTC
      const hours = (d.hourly?.time || []).map((t, i) => ({
        t: Date.parse(t + 'Z') - offset,
        temp: d.hourly.temperature_2m[i],
        rain: d.hourly.precipitation_probability[i],
        code: d.hourly.weather_code[i],
      }));
      const at = ms => {
        if (!hours.length || ms < hours[0].t || ms > hours[hours.length - 1].t + H) return null;
        return hours.reduce((best, h) => Math.abs(h.t - ms) < Math.abs(best.t - ms) ? h : best);
      };
      /** Data locale del circuito ('AAAA-MM-GG') di un istante */
      const localDay = ms => new Date(ms + offset).toISOString().slice(0, 10);

      return { days, at, localDay };
    },
  };
})();
