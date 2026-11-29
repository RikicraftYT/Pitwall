/* ==========================================================
   Andamento del Mondiale per il robot: il calcolo è in js/core/progress.js
   (lo stesso che usa l'app per la F1), caricato qui come nel browser.
   ========================================================== */

import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { Paddock: {}, Math, Number, Map, Set };
vm.runInNewContext(readFileSync(new URL('../../js/core/progress.js', import.meta.url), 'utf8'), ctx);

export const buildProgress = (rounds, useTable = false) => JSON.parse(JSON.stringify(ctx.Paddock.progress.build(rounds, useTable)));
export const pointsOf = (...a) => ctx.Paddock.progress.pointsOf(...a);
export const buildTotals = (rounds, keyOf, mode = 'sum', useTable = false) =>
  JSON.parse(JSON.stringify(ctx.Paddock.progress.totals(rounds, keyOf, mode, useTable)));
