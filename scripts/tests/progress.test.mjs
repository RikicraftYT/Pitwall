// Andamento del Mondiale (scripts/lib/progress.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProgress, pointsOf } from '../lib/progress.mjs';

const row = (pos, name, points, out = false) => ({ pos, name, team: 'T', points, out });
const rounds = [
  { round: 1, id: 'A', name: 'GP A', sessions: [
    { label: 'Sprint', kind: 'sprint', rows: [row(1, 'Uno', 12), row(2, 'Due', 9)] },
    { label: 'Gara', kind: 'race', rows: [row(1, 'Due', 25), row('–', 'Uno', 0, true)] },
  ] },
  { round: 2, id: 'B', name: 'GP B', sessions: [
    { label: 'Sprint', kind: 'sprint', rows: [row(1, 'Tre', 12)] },
    { label: 'Gara', kind: 'race', rows: [row(1, 'Uno', 25), row(3, 'Tre', 16)] },
  ] },
  { round: 3, id: 'C', name: 'GP C', sessions: [{ label: 'Gara', kind: 'race' }] },   // non ancora corsa
];

test('punti progressivi, vittorie e podi (solo gare, non sprint)', () => {
  const p = buildProgress(rounds);
  assert.equal(p.rounds.length, 2, 'il round non ancora corso non conta');
  const by = Object.fromEntries(p.riders.map(r => [r.name, r]));
  assert.deepEqual(by.Uno.cum, [12, 37]);
  assert.deepEqual(by.Due.cum, [34, 34]);
  assert.deepEqual(by.Tre.cum, [0, 28], 'arrivato al secondo round: zero prima');
  assert.equal(by.Uno.wins, 1);
  assert.equal(by.Tre.podiums, 1);
  assert.equal(by.Uno.res[0][1].p, 'R');
  assert.equal(p.riders[0].name, 'Uno', 'ordinati per punti');
});

test('Superbike: punti dalla tabella del regolamento', () => {
  assert.equal(pointsOf({ pos: 1 }, 'race', true), 25);
  assert.equal(pointsOf({ pos: 2 }, 'sprint', true), 9);
  assert.equal(pointsOf({ pos: 16 }, 'race', true), 0);
  assert.equal(pointsOf({ pos: 1, out: true }, 'race', true), 0);
  assert.equal(pointsOf({ pos: 1, points: 12.5 }, 'race', false), 12.5);
});

test('squadre (somma) e costruttori (solo il meglio piazzato)', async () => {
  const { buildTotals } = await import('../lib/progress.mjs');
  const r = (pos, name, team, maker, points) => ({ pos, name, team, maker, points });
  const rounds = [{ round: 1, id: 'A', name: 'A', sessions: [
    { label: 'Gara', kind: 'race', rows: [r(1, 'Uno', 'T1', 'M1', 25), r(2, 'Due', 'T1', 'M1', 20), r(3, 'Tre', 'T2', 'M2', 16)] },
  ] }];
  const teams = Object.fromEntries(buildTotals(rounds, x => x.team, 'sum').map(g => [g.name, g.points]));
  assert.deepEqual(teams, { T1: 45, T2: 16 });
  const makers = Object.fromEntries(buildTotals(rounds, x => x.maker, 'best').map(g => [g.name, g.points]));
  assert.deepEqual(makers, { M1: 25, M2: 16 });
});
