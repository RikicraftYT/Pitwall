// Scelta della stagione da mostrare (scripts/lib/season.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseSeason, seasonStart } from '../lib/season.mjs';

// Fonte finta: 2026 con orari, 2027 solo con le date (come il calendario provvisorio MotoGP)
const CALENDARS = {
  2026: [{ name: 'Thailand', country: 'TH', dateStart: '2026-02-27', dateEnd: '2026-03-01',
           sessions: [{ start: '2026-02-27T03:45:00.000Z' }] }],
  2027: [{ name: 'Grand Prix of Thailand', country: 'TH', dateStart: '2027-03-05', dateEnd: '2027-03-07', sessions: [] }],
};
const def = { calendar: async ({ year }) => ({ season: String(year), weekends: CALENDARS[year] || [] }) };
const at = iso => new Date(iso).getTime();

test('inizio stagione: prima sessione, o primo giorno se mancano gli orari', () => {
  assert.equal(seasonStart({ weekends: CALENDARS[2026] }), '2026-02-27T03:45:00.000Z');
  assert.equal(seasonStart({ weekends: CALENDARS[2027] }), '2027-03-05T00:00:00Z');
});

test('a fine stagione resta quella vecchia e annuncia la nuova', async () => {
  const r = await chooseSeason(def, { now: at('2026-12-10T10:00:00Z') });
  assert.equal(r.year, 2026);
  assert.equal(r.next.season, '2027');
  assert.equal(r.next.first.dateStart, '2027-03-05');
  assert.equal(r.next.rounds, 1);
});

test('a gennaio resta la stagione dell\'anno prima', async () => {
  const r = await chooseSeason(def, { now: at('2027-01-10T10:00:00Z') });
  assert.equal(r.year, 2026);
});

test('14 giorni prima del primo weekend passa alla nuova', async () => {
  assert.equal((await chooseSeason(def, { now: at('2027-02-18T00:00:00Z') })).year, 2026);
  assert.equal((await chooseSeason(def, { now: at('2027-02-20T00:00:00Z') })).year, 2027);
});

test('senza calendario successivo next è null', async () => {
  const r = await chooseSeason(def, { now: at('2027-06-01T00:00:00Z') });
  assert.equal(r.year, 2027);
  assert.equal(r.next, null);
});

test('anno forzato (variabile YEAR)', async () => {
  assert.equal((await chooseSeason(def, { now: at('2027-06-01T00:00:00Z'), forcedYear: 2026 })).year, 2026);
});
