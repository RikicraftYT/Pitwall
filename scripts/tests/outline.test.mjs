// Sagome dei circuiti (scripts/lib/outline.mjs) su una pista inventata
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, bestLoop, toSvgPath, distance } from '../lib/outline.mjs';

// Punti su un quadrato di circa 1 km di lato (vicino all'equatore, 0.009° ≈ 1 km)
const P = { A: [0, 0], B: [0, 0.009], C: [0.009, 0.009], D: [0.009, 0], M: [0.0045, 0.009], N: [0.0045, 0] };
const way = (id, names, tags = {}) => ({
  id, tags: { highway: 'raceway', ...tags },
  nodes: names, geometry: names.map(n => ({ lat: P[n][0], lon: P[n][1] })),
});
// Anello A-B-C-D-A (~4 km), variante M-N che taglia a metà (giro corto ~3 km), corsia box
const ways = [
  way(1, ['A', 'B']), way(2, ['B', 'M', 'C']), way(3, ['C', 'D']), way(4, ['D', 'N', 'A']),
  way(5, ['M', 'N'], { name: 'Variante' }),
  way(6, ['A', 'C'], { name: 'Pit lane' }),
];

test('la corsia box non entra nella rete', () => {
  const g = buildGraph(ways);
  assert.ok(!g.edges.some(e => (e.a === 'A' && e.b === 'C') || (e.a === 'C' && e.b === 'A')));
});

test('sceglie il giro con la lunghezza più vicina a quella ufficiale', () => {
  const g = buildGraph(ways);
  const full = 4 * distance({ lat: 0, lon: 0 }, { lat: 0, lon: 0.009 });
  const long = bestLoop(g, full);
  assert.ok(long && long.error < 0.02, 'giro lungo non trovato');
  const short = bestLoop(g, full * 0.75);
  assert.ok(short && Math.abs(short.length - full * 0.75) / (full * 0.75) < 0.02, 'giro corto non trovato');
});

test('nessun giro entro la tolleranza: nessuna sagoma', () => {
  assert.equal(bestLoop(buildGraph(ways), 10000), null);
});

test('un giro chiuso resta un giro, non diventa un punto', () => {
  // Cerchio di 200 punti che si chiude sul primo
  const pts = Array.from({ length: 201 }, (_, i) => ({ lat: 0.01 * Math.sin(i / 100 * Math.PI), lon: 0.01 * Math.cos(i / 100 * Math.PI) }));
  const { d } = toSvgPath(pts);
  assert.ok(d.split('L').length > 12, `troppo pochi punti: ${d}`);
});

test('disegno SVG con proporzioni vere', () => {
  const { viewBox, d } = toSvgPath([{ lat: 0, lon: 0 }, { lat: 0, lon: 0.018 }, { lat: 0.009, lon: 0.018 }, { lat: 0.009, lon: 0 }]);
  assert.equal(viewBox, '0 0 100 54');
  assert.match(d, /^M[\d. L]+Z$/);
});
