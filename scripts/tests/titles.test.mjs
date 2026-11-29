// Campioni già matematici (js/core/titles.js, codice dell'app caricato come nel browser)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { Paddock: {} };
vm.runInNewContext(readFileSync(new URL('../../js/core/titles.js', import.meta.url), 'utf8'), ctx);
const { champions, contenders } = ctx.Paddock.titles;

// Calendario con una gara e una sprint ancora da correre
const cal = { season: '2026', weekends: [
  { round: 21, sessions: [{ kind: 'sprint' }, { kind: 'race' }] },
  { round: 22, sessions: [{ kind: 'sprint', left: true }, { kind: 'race', left: true }] },
] };
const includes = (w, s) => !s.left;
const table = (id, a, b) => ({ id, rows: [{ pos: 1, points: a }, { pos: 2, points: b }] });

test('MotoGP piloti: in palio 25 + 12 = 37 punti', () => {
  const st = { season: '2026', includes, tables: [table('riders', 438, 400), table('teams', 500, 467)] };
  assert.deepEqual({ ...champions('motogp', st, cal) }, { riders: true });          // 38 > 37
  const tie = { ...st, tables: [table('riders', 437, 400)] };                       // 37 = 37: non ancora
  assert.deepEqual({ ...champions('motogp', tie, cal) }, {});
});

test('squadre MotoGP: due piloti, 45 + 21 = 66 punti', () => {
  const st = { season: '2026', includes, tables: [table('teams', 567, 500)] };
  assert.deepEqual({ ...champions('motogp', st, cal) }, { teams: true });
});

test('F1: sprint da 8 punti, costruttori 43 + 15', () => {
  const st = { season: '2026', includes, tables: [table('drivers', 134, 100), table('constructors', 158, 100)] };
  assert.deepEqual({ ...champions('f1', st, cal) }, { drivers: true });             // 34 > 33; 58 = 58 no
});

test('a stagione finita basta un punto di vantaggio', () => {
  const st = { season: '2026', includes: () => true, tables: [table('riders', 101, 100)] };
  assert.deepEqual({ ...champions('sbk', st, cal) }, { riders: true });
});

test('se non si sa cosa è in classifica, o la stagione è un\'altra: niente corona', () => {
  assert.deepEqual({ ...champions('motogp', { season: '2026', tables: [table('riders', 999, 0)] }, cal) }, {});
  assert.deepEqual({ ...champions('motogp', { season: '2025', includes, tables: [table('riders', 999, 0)] }, cal) }, {});
});

test('chi può ancora vincere: distacco non più grande dei punti in palio', () => {
  const st = { season: '2026', includes, tables: [{ id: 'riders', rows: [
    { pos: 1, name: 'A', points: 400 }, { pos: 2, name: 'B', points: 370 }, { pos: 3, name: 'C', points: 363 }, { pos: 4, name: 'D', points: 362 },
  ] }] };
  const c = contenders('motogp', st, cal).riders;          // in palio 37
  assert.equal(c.points, 37);
  assert.deepEqual(c.list.map(x => x.name), ['B', 'C']);    // D è a 38: fuori
  assert.deepEqual({ ...contenders('motogp', { ...st, includes: () => true }, cal) }, {}, 'stagione finita: nessuno');
});
