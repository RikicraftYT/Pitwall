// Meteo: codici Open-Meteo e conversione delle ore locali del circuito in UTC
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const load = (ctx, f) => vm.runInContext(readFileSync(new URL(`../../js/${f}`, import.meta.url), 'utf8'), ctx);

test('codici meteo WMO', () => {
  const ctx = vm.createContext({ Paddock: { config: { MIN: 6e4, H: 36e5, DAY: 864e5, locale: 'it-IT' } }, Intl });
  load(ctx, 'core/utils.js');
  const w = c => ctx.Paddock.utils.weather(c).kind;
  assert.equal(w(0), 'sun');
  assert.equal(w(2), 'partly');
  assert.equal(w(3), 'cloud');
  assert.equal(w(63), 'rain');
  assert.equal(w(81), 'rain');
  assert.equal(w(95), 'storm');
});

test('previsioni: ora locale del circuito -> UTC, giorni del circuito', async () => {
  const data = {
    utc_offset_seconds: 3 * 3600,     // Qatar, UTC+3
    daily: { time: ['2026-11-29'], weather_code: [0], temperature_2m_max: [30], temperature_2m_min: [20], precipitation_probability_max: [5] },
    hourly: { time: ['2026-11-29T18:00', '2026-11-29T19:00'], temperature_2m: [25, 24], precipitation_probability: [0, 10], weather_code: [0, 3] },
  };
  const ctx = vm.createContext({ Paddock: { config: { H: 36e5 }, cache: { getJSON: async () => data }, api: {} } });
  load(ctx, 'api/weather.js');
  const fc = await ctx.Paddock.api.weather.forecast(25.49, 51.45);
  // La gara alle 16:00 UTC è alle 19:00 in Qatar
  assert.equal(fc.at(Date.parse('2026-11-29T16:00:00Z')).temp, 24);
  assert.equal(fc.localDay(Date.parse('2026-11-29T22:30:00Z')), '2026-11-30');
  assert.equal(fc.days.get('2026-11-29').max, 30);
  assert.equal(fc.at(Date.parse('2026-12-05T16:00:00Z')), null, 'fuori dalle previsioni');
});
