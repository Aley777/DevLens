/** edges: [{source, target, kind}] */
export function buildAdjacency(nodes, edges, { skipTypeOnly = false } = {}) {
  const adj = new Map(nodes.map((n) => [n, []]));
  const seen = new Set();
  for (const e of edges) {
    if (skipTypeOnly && e.kind === 'type') continue;
    if (e.source === e.target || !adj.has(e.source) || !adj.has(e.target)) continue;
    const k = `${e.source}\u0000${e.target}`;
    if (seen.has(k)) continue;
    seen.add(k);
    adj.get(e.source).push(e.target);
  }
  return adj;
}

/** Tarjan SCC (iteratif: büyük grafiklerde stack overflow olmaz). */
export function stronglyConnected(nodes, adj) {
  let index = 0;
  const idx = new Map(), low = new Map(), on = new Set(), stack = [], sccs = [];
  for (const root of nodes) {
    if (idx.has(root)) continue;
    idx.set(root, index); low.set(root, index); index++; stack.push(root); on.add(root);
    const frames = [{ v: root, i: 0 }];
    while (frames.length) {
      const f = frames[frames.length - 1];
      const nb = adj.get(f.v) || [];
      if (f.i < nb.length) {
        const w = nb[f.i++];
        if (!idx.has(w)) { idx.set(w, index); low.set(w, index); index++; stack.push(w); on.add(w); frames.push({ v: w, i: 0 }); }
        else if (on.has(w)) low.set(f.v, Math.min(low.get(f.v), idx.get(w)));
      } else {
        frames.pop();
        if (frames.length) { const p = frames[frames.length - 1].v; low.set(p, Math.min(low.get(p), low.get(f.v))); }
        if (low.get(f.v) === idx.get(f.v)) {
          const comp = []; let w;
          do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== f.v);
          sccs.push(comp);
        }
      }
    }
  }
  return sccs;
}

/** SCC içinde başlangıç düğümüne dönen en kısa halka (örnek döngü yolu). */
export function shortestCycle(component, adj) {
  const set = new Set(component);
  const start = [...component].sort()[0];
  const prev = new Map([[start, null]]);
  const queue = [start];
  while (queue.length) {
    const v = queue.shift();
    for (const w of adj.get(v) || []) {
      if (!set.has(w)) continue;
      if (w === start) { const path = [v]; let c = v; while (prev.get(c) !== null) { c = prev.get(c); path.push(c); } return [...path.reverse(), start]; }
      if (!prev.has(w)) { prev.set(w, v); queue.push(w); }
    }
  }
  return [start];
}

export function findCycles(nodes, edges) {
  const adj = buildAdjacency(nodes, edges, { skipTypeOnly: true });
  return stronglyConnected(nodes, adj)
    .filter((c) => c.length > 1)
    .map((c) => ({ files: c.sort(), sample: shortestCycle(c, adj) }))
    .sort((a, b) => b.files.length - a.files.length);
}

export function degreeMetrics(nodes, edges) {
  const fanIn = new Map(nodes.map((n) => [n, new Set()]));
  const fanOut = new Map(nodes.map((n) => [n, new Set()]));
  for (const e of edges) {
    if (e.source === e.target || !fanOut.has(e.source) || !fanIn.has(e.target)) continue;
    fanOut.get(e.source).add(e.target);
    fanIn.get(e.target).add(e.source);
  }
  return { fanIn: (n) => fanIn.get(n)?.size || 0, fanOut: (n) => fanOut.get(n)?.size || 0 };
}

/** Verilen dosyalara doğrudan/dolaylı bağımlı tüm dosyalar (PR blast radius). */
export function transitiveDependents(starts, edges, maxDepth = 6) {
  const rev = new Map();
  for (const e of edges) { if (!rev.has(e.target_path ?? e.target)) rev.set(e.target_path ?? e.target, []); rev.get(e.target_path ?? e.target).push(e.source_path ?? e.source); }
  const depth = new Map();
  let frontier = [...starts];
  starts.forEach((s) => depth.set(s, 0));
  for (let d = 1; d <= maxDepth && frontier.length; d++) {
    const next = [];
    for (const v of frontier) for (const w of rev.get(v) || []) if (!depth.has(w)) { depth.set(w, d); next.push(w); }
    frontier = next;
  }
  for (const s of starts) depth.delete(s);
  return depth;
}

export const folderOf = (path, depth = 2) => {
  const parts = path.split('/').slice(0, -1);
  return parts.length ? parts.slice(0, depth).join('/') : '(kök)';
};
