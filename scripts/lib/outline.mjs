/* ==========================================================
   Sagome dei circuiti: dalla geometria (OpenStreetMap o GeoJSON)
   a un disegno SVG leggero. Nessuna dipendenza, solo matematica.

   Da OpenStreetMap arrivano tutti i tratti di pista intorno al
   circuito (tracciato, varianti, corsia box, a volte la pista di
   kart). Si costruisce la rete dei tratti e, tra i giri chiusi che
   si possono percorrere, si sceglie quello con la lunghezza più
   vicina a quella ufficiale. Se nessuno si avvicina abbastanza,
   niente sagoma: meglio nessun disegno che uno sbagliato.
   ========================================================== */

const R = 6371008.8;   // raggio medio della Terra in metri
const rad = d => d * Math.PI / 180;

/** Distanza in metri tra due punti { lat, lon } */
export function distance(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Lunghezza di una linea di punti, in metri */
export function lineLength(points) {
  let m = 0;
  for (let i = 1; i < points.length; i++) m += distance(points[i - 1], points[i]);
  return m;
}

// Tratti che non fanno parte del tracciato di gara
const EXCLUDE = /pit|box|kart|paddock|service|drag|oval|motocross|access/i;

/**
 * Rete dei tratti di pista. ways = elementi Overpass con `nodes` e `geometry`
 * (out body geom). I tratti si spezzano agli incroci, così ogni lato della rete
 * va da un incrocio (o un'estremità) al successivo.
 * @returns { edges: [{ a, b, points, length }] }
 */
export function buildGraph(ways) {
  const usable = ways.filter(w => {
    const t = w.tags || {};
    if (t.area === 'yes' || t.service) return false;
    const text = [t.name, t.ref, t.description, t.raceway, t['name:en']].filter(Boolean).join(' ');
    return !EXCLUDE.test(text) && w.nodes?.length >= 2 && w.geometry?.length === w.nodes.length;
  });

  // Quante volte compare ogni nodo: gli incroci sono i nodi condivisi
  const uses = new Map();
  usable.forEach(w => w.nodes.forEach((n, i) => {
    const end = i === 0 || i === w.nodes.length - 1;
    uses.set(n, (uses.get(n) || 0) + (end ? 1 : 2));
  }));
  const isJunction = n => (uses.get(n) || 0) !== 2;

  const edges = [];
  for (const w of usable) {
    let start = 0;
    for (let i = 1; i < w.nodes.length; i++) {
      if (i === w.nodes.length - 1 || isJunction(w.nodes[i])) {
        const points = w.geometry.slice(start, i + 1).map(p => ({ lat: p.lat, lon: p.lon }));
        edges.push({ a: w.nodes[start], b: w.nodes[i], points, length: lineLength(points) });
        start = i;
      }
    }
  }
  return { edges };
}

/**
 * Il giro chiuso con la lunghezza più vicina a target (metri).
 * Ricerca in profondità con un limite di passi: le reti dei circuiti sono piccole.
 * @returns { points, length, error } oppure null se nessun giro è entro la tolleranza
 */
export function bestLoop(graph, target, tolerance = 0.08, maxSteps = 400000) {
  const adj = new Map();
  graph.edges.forEach((e, i) => {
    if (!adj.has(e.a)) adj.set(e.a, []);
    if (!adj.has(e.b)) adj.set(e.b, []);
    adj.get(e.a).push(i);
    if (e.b !== e.a) adj.get(e.b).push(i);
  });

  let best = null, steps = 0;
  const consider = (edgeIds, length) => {
    const error = Math.abs(length - target) / target;
    if (error <= tolerance && (!best || error < best.error)) best = { edgeIds: [...edgeIds], length, error };
  };

  // Tratto che si chiude da solo (un'unica linea ad anello)
  graph.edges.forEach((e, i) => { if (e.a === e.b) consider([i], e.length); });

  const starts = [...adj.keys()];
  for (const s of starts) {
    const usedEdges = new Set(), visited = new Set([s]), path = [];
    const dfs = (node, length) => {
      if (++steps > maxSteps) return;
      for (const ei of adj.get(node)) {
        if (usedEdges.has(ei)) continue;
        const e = graph.edges[ei];
        if (e.a === e.b) continue;
        const next = e.a === node ? e.b : e.a;
        const len = length + e.length;
        if (len > target * (1 + tolerance)) continue;
        if (next === s) { if (path.length >= 1) consider([...path, ei], len); continue; }
        if (visited.has(next)) continue;
        usedEdges.add(ei); visited.add(next); path.push(ei);
        dfs(next, len);
        path.pop(); visited.delete(next); usedEdges.delete(ei);
      }
    };
    dfs(s, 0);
    if (steps > maxSteps) break;
  }
  if (!best) return null;
  return { points: chainEdges(graph, best.edgeIds), length: best.length, error: best.error };
}

/** Mette in fila i punti dei lati di un giro, girando ogni lato nel verso giusto */
function chainEdges(graph, edgeIds) {
  const es = edgeIds.map(i => graph.edges[i]);
  if (es.length === 1) return es[0].points;
  // Il nodo di partenza è quello che il primo lato non condivide con il secondo
  let node = (es[0].a === es[1].a || es[0].a === es[1].b) ? es[0].b : es[0].a;
  const out = [];
  for (const e of es) {
    const pts = e.a === node ? e.points : [...e.points].reverse();
    out.push(...(out.length ? pts.slice(1) : pts));
    node = e.a === node ? e.b : e.a;
  }
  return out;
}

/** Semplifica una linea (Ramer–Douglas–Peucker) su coordinate x, y */
export function simplify(pts, eps) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let maxD = -1, idx = 0;
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  for (let i = 1; i < pts.length - 1; i++) {
    // Distanza dalla retta a-b; se a e b coincidono (giro chiuso), distanza dal punto a
    const d = len < 1e-9
      ? Math.hypot(pts[i].x - a.x, pts[i].y - a.y)
      : Math.abs(dy * pts[i].x - dx * pts[i].y + b.x * a.y - b.y * a.x) / len;
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD <= eps) return [a, b];
  return [...simplify(pts.slice(0, idx + 1), eps).slice(0, -1), ...simplify(pts.slice(idx), eps)];
}

/**
 * Da punti { lat, lon } a un disegno SVG: nord in alto, proporzioni vere,
 * larghezza 100 e altezza in proporzione (o viceversa per i circuiti alti e stretti).
 * @returns { viewBox, d }
 */
export function toSvgPath(points, size = 100, pad = 4) {
  const lat0 = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const k = Math.cos(rad(lat0));
  const xy = points.map(p => ({ x: p.lon * k, y: -p.lat }));
  const minX = Math.min(...xy.map(p => p.x)), maxX = Math.max(...xy.map(p => p.x));
  const minY = Math.min(...xy.map(p => p.y)), maxY = Math.max(...xy.map(p => p.y));
  const scale = (size - 2 * pad) / Math.max(maxX - minX, maxY - minY);
  const w = Math.round((maxX - minX) * scale + 2 * pad), h = Math.round((maxY - minY) * scale + 2 * pad);
  const scaled = xy.map(p => ({ x: (p.x - minX) * scale + pad, y: (p.y - minY) * scale + pad }));
  const simple = simplify(scaled, 0.25);
  const f = n => Math.round(n * 10) / 10;
  const d = 'M' + simple.map(p => `${f(p.x)} ${f(p.y)}`).join('L') + 'Z';
  return { viewBox: `0 0 ${w} ${h}`, d };
}
