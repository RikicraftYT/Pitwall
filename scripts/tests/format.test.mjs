// Funzioni di formattazione del robot: tempi, nomi, codici paese, colori
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lapFromMs, totalFromMs, gapFromMs, cleanTime, lapsDown, titleCase, toUtcIso, addMinutes, iso2, makerColor } from '../lib/format.mjs';
import { packedToMs } from '../sources/sbk.mjs';

test('tempi sul giro e totali', () => {
  assert.equal(lapFromMs(98155), '1:38.155');
  assert.equal(lapFromMs(0), '');
  assert.equal(totalFromMs(1976372), '32:56.372');
  assert.equal(totalFromMs(3730120), '1:02:10.120');
  assert.equal(gapFromMs(4696), '+4.696');
  assert.equal(gapFromMs(-1), '');
  assert.equal(cleanTime('01:30.132'), '1:30.132');
  assert.equal(cleanTime('00:40:46.582'), '40:46.582');
});

test('giri di distacco al singolare e al plurale', () => {
  assert.equal(lapsDown(1), '+1 giro');
  assert.equal(lapsDown(3), '+3 giri');
});

test('nomi in maiuscolo diventano leggibili', () => {
  assert.equal(titleCase('PETRONAS GRAND PRIX OF MALAYSIA '), 'Petronas Grand Prix of Malaysia');
  assert.equal(titleCase('MOTOGP GRAND PRIX OF THE AMERICAS'), 'MotoGP Grand Prix of the Americas');
});

test('orari con fuso in formato +0800 diventano ISO in UTC', () => {
  assert.equal(toUtcIso('2026-10-30T10:45:00+0800'), '2026-10-30T02:45:00.000Z');
  assert.equal(toUtcIso(''), null);
  assert.equal(addMinutes('2026-10-30T02:45:00.000Z', 45), '2026-10-30T03:30:00.000Z');
});

test('codici paese a 3 lettere', () => {
  assert.equal(iso2('ESP'), 'ES');
  assert.equal(iso2('it'), 'IT');
  assert.equal(iso2('XXX'), null);
});

test('colore dal costruttore, poi dalla squadra', () => {
  assert.equal(makerColor('Ducati'), '#C51E14');
  assert.equal(makerColor(null, 'Aruba.it Racing - Ducati'), '#C51E14');
  assert.equal(makerColor('Sconosciuto'), null);
});

test('tempi "compattati" della Superbike', () => {
  assert.equal(packedToMs(3256372), (32 * 60 + 56) * 1000 + 372);
  assert.equal(packedToMs(136643), 96643);
  assert.equal(packedToMs(10210012), 3730012);            // oltre l'ora: 1 02 10 012 = 1:02:10.012
  assert.equal(packedToMs(0), 0);
});
