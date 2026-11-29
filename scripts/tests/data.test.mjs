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
        for (const r of s.rows) {
          assert.ok(r.name != null && r.pos != null, `${f} ${sid}: riga incompleta`);
          // Campi facoltativi aggiunti con le classifiche più complete
          if (r.gapMs != null) assert.ok(Number.isFinite(r.gapMs) && r.gapMs >= 0, `${f} ${sid}: gapMs non valido (${r.name})`);
          if (r.lapsBehind != null) assert.ok(Number.isInteger(r.lapsBehind) && r.lapsBehind >= 0, `${f} ${sid}: lapsBehind non valido`);
          if (r.laps != null) assert.ok(Number.isInteger(r.laps) && r.laps >= 0, `${f} ${sid}: laps non valido`);
        }
        for (const k of ['fastestLap', 'lapRecord']) {
          if (s[k]) assert.ok(s[k].name && /^\d+:\d\d\.\d{3}$/.test(s[k].time), `${f} ${sid}: ${k} non valido (${JSON.stringify(s[k])})`);
        }
      }
    }
  });
}

for (const id of SERIES) {
  test(`${id}: andamento del Mondiale`, () => {
    const p = join(DATA, id, 'progress.json');
    if (!existsSync(p)) return;
    const pr = read(p);
    for (const r of pr.riders) {
      assert.equal(r.cum.length, pr.rounds.length, `${r.name}: punti progressivi incompleti`);
      assert.equal(r.res.length, pr.rounds.length, `${r.name}: risultati incompleti`);
      assert.ok(r.cum.every((v, i) => Number.isFinite(v) && (i === 0 || v >= r.cum[i - 1])), `${r.name}: punti progressivi non crescenti`);
    }
    // Squadre e costruttori: stessa lunghezza dei round, punti che non calano
    for (const [tid, list] of Object.entries(pr.groups || {})) {
      for (const g of list) {
        assert.equal(g.cum.length, pr.rounds.length, `${tid} ${g.name}: andamento incompleto`);
        assert.ok(g.cum.every((v, i) => Number.isFinite(v) && (i === 0 || v >= g.cum[i - 1])), `${tid} ${g.name}: punti non crescenti`);
      }
    }
    // Gare già in classifica: "weekend:sessione", o null se le somme non coincidono con la classifica
    if (pr.includes != null) assert.ok(Array.isArray(pr.includes) && pr.includes.every(x => /^[^:]+:[A-Z0-9]+$/.test(x)), 'includes non valido');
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

test('circuiti', () => {
  const p = join(DATA, 'circuits.json');
  if (!existsSync(p)) return;
  const { circuits } = read(p);
  assert.ok(Array.isArray(circuits) && circuits.length > 0, 'nessun circuito');
  const ids = new Set();
  for (const c of circuits) {
    assert.ok(c.id && !ids.has(c.id), `id mancante o doppio: ${c.id}`);
    ids.add(c.id);
    assert.ok(c.name && Array.isArray(c.names) && c.names.length, `${c.id}: nomi mancanti`);
    assert.ok(Number.isFinite(c.lat) && Number.isFinite(c.lng), `${c.id}: coordinate`);
    if (c.outline) {
      assert.match(c.outline.viewBox, /^0 0 \d+ \d+$/, `${c.id}: viewBox`);
      assert.match(c.outline.d, /^M[\d. L]+Z$/, `${c.id}: sagoma`);
    }
    if (c.wiki) assert.match(c.wiki.url, /^https:\/\/(it|en)\.wikipedia\.org\//, `${c.id}: link Wikipedia`);
  }
});
