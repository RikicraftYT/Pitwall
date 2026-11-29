// Formato dei file prodotti dal robot (data/): se una fonte cambia e il robot
// scrive dati rotti, questo test fallisce e il workflow non fa il commit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const DATA = new URL('../../data/', import.meta.url).pathname;
const SERIES = ['motogp', 'moto2', 'moto3', 'sbk'];
const KINDS = new Set(['practice', 'quali', 'sprintQuali', 'sprint', 'race']);
const read = p => JSON.parse(readFileSync(p, 'utf8'));
const isIso = s => typeof s === 'string' && !isNaN(Date.parse(s));
const isDay = s => s == null || /^\d{4}-\d{2}-\d{2}$/.test(s);

for (const id of SERIES) {
  const dir = join(DATA, id);
  if (!existsSync(dir)) continue;

  test(`${id}: calendario`, () => {
    const cal = read(join(dir, 'calendar.json'));
    assert.match(cal.season, /^\d{4}$/);
    assert.ok(cal.weekends.length > 0, 'nessun weekend');
    const ids = new Set();
    for (const w of cal.weekends) {
      assert.ok(w.id && !ids.has(w.id), `id del weekend mancante o doppio: ${w.id}`);
      ids.add(w.id);
      assert.ok(Number.isInteger(w.round) && w.round > 0, `round non valido in ${w.id}`);
      assert.ok(w.name, `nome mancante in ${w.id}`);
      assert.ok(isDay(w.dateStart) && isDay(w.dateEnd), `date non valide in ${w.id}`);
      for (const s of w.sessions) {
        assert.ok(s.id && s.label, `sessione senza id o nome in ${w.id}`);
        assert.ok(KINDS.has(s.kind), `tipo di sessione sconosciuto: ${s.kind}`);
        assert.ok(isIso(s.start) && isIso(s.end) && s.start < s.end, `orari non validi: ${w.id} ${s.id}`);
      }
    }
    if (cal.next) {
      assert.match(cal.next.season, /^\d{4}$/);
      assert.ok(isIso(cal.next.start));
    }
  });

  test(`${id}: classifiche`, () => {
    const st = read(join(dir, 'standings.json'));
    assert.ok(Array.isArray(st.tables));
    for (const t of st.tables) {
      assert.ok(t.id && t.label, 'tabella senza id o nome');
      for (const r of t.rows) {
        assert.ok(r.name, `riga senza nome in ${t.id}`);
        assert.ok(Number.isFinite(Number(r.points)), `punti non numerici in ${t.id}: ${r.name}`);
      }
    }
    for (const f of readdirSync(dir).filter(f => /^\d{4}-.+\.json$/.test(f))) {
      const wk = read(join(dir, f));
      for (const [sid, s] of Object.entries(wk.sessions || {})) {
        assert.ok(Array.isArray(s.rows), `${f} ${sid}: righe mancanti`);
        for (const r of s.rows) assert.ok(r.name != null && r.pos != null, `${f} ${sid}: riga incompleta`);
      }
    }
  });
}

test('stato del robot', () => {
  const p = join(DATA, 'status.json');
  if (!existsSync(p)) return;
  const st = read(p);
  assert.ok(isIso(st.run));
  for (const [id, s] of Object.entries(st.series)) {
    assert.ok(s.ok == null || isIso(s.ok), `${id}: ok non valido`);
    assert.ok(s.error == null || isIso(s.failingSince), `${id}: errore senza data`);
  }
});
