import { posix } from 'node:path';

const JS_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.json'];

function parseJsonLoose(text) {
  try {
    return JSON.parse(text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'));
  } catch { return null; }
}
const pkgName = (spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);

/**
 * allPaths: repodaki tüm dosya yolları
 * contents: Map(path -> içerik) (tsconfig, package.json, go.mod vb.)
 * javaFqcn: Map(fqcn -> path)
 */
export function createResolver(allPaths, contents, javaFqcn = new Map()) {
  const pathSet = new Set(allPaths);

  // --- tsconfig / jsconfig alias'ları ---
  const aliases = [];
  for (const [p, text] of contents) {
    if (!/(^|\/)(tsconfig[^/]*|jsconfig)\.json$/.test(p)) continue;
    const co = parseJsonLoose(text)?.compilerOptions;
    if (!co) continue;
    const dir = posix.dirname(p) === '.' ? '' : posix.dirname(p);
    const baseUrl = posix.normalize(posix.join(dir, co.baseUrl || '.')).replace(/^\.$/, '');
    for (const [k, targets] of Object.entries(co.paths || {})) {
      aliases.push({ star: k.endsWith('*'), prefix: k.replace(/\*$/, ''), targets: (targets || []).map((t) => posix.normalize(posix.join(baseUrl, t.replace(/\*$/, '')))) });
    }
  }
  // --- monorepo workspace paketleri ---
  const workspaces = new Map();
  for (const [p, text] of contents) {
    if (!p.endsWith('package.json')) continue;
    const j = parseJsonLoose(text);
    if (j?.name) workspaces.set(j.name, { dir: posix.dirname(p) === '.' ? '' : posix.dirname(p), main: j.module || j.main || j.source });
  }
  // --- Go ---
  const goMod = [...contents].find(([p]) => p === 'go.mod' || p.endsWith('/go.mod'));
  const goModule = goMod?.[1].match(/^module\s+(\S+)/m)?.[1];
  const goDirs = new Map();
  for (const p of allPaths) {
    if (!p.endsWith('.go') || p.endsWith('_test.go')) continue;
    const d = posix.dirname(p) === '.' ? '' : posix.dirname(p);
    if (!goDirs.has(d)) goDirs.set(d, []);
    goDirs.get(d).push(p);
  }

  function tryFile(base) {
    if (pathSet.has(base)) return base;
    for (const e of JS_EXT) if (pathSet.has(base + e)) return base + e;
    for (const e of JS_EXT) if (pathSet.has(`${base}/index${e}`)) return `${base}/index${e}`;
    const m = base.match(/^(.*)\.[cm]?jsx?$/); // TS ESM: './x.js' -> x.ts
    if (m) for (const e of ['.ts', '.tsx', '.mts', '.cts']) if (pathSet.has(m[1] + e)) return m[1] + e;
    return null;
  }
  const join = (a, b) => { const r = posix.normalize(posix.join(a, b)); return r.startsWith('..') ? null : r.replace(/^\.\//, ''); };

  function resolveJs(from, spec) {
    const dir = posix.dirname(from) === '.' ? '' : posix.dirname(from);
    if (spec.startsWith('.')) { const b = join(dir, spec); return { target: b !== null ? tryFile(b) : null, external: null }; }
    for (const a of aliases) {
      const hit = a.star ? spec.startsWith(a.prefix) : spec === a.prefix;
      if (!hit) continue;
      const rest = a.star ? spec.slice(a.prefix.length) : '';
      for (const t of a.targets) { const f = tryFile(t === '.' ? rest : join(t, rest) ?? ''); if (f) return { target: f, external: null }; }
    }
    const name = pkgName(spec);
    const ws = workspaces.get(name);
    if (ws) {
      const sub = spec.slice(name.length).replace(/^\//, '');
      const cands = sub ? [join(ws.dir, sub), join(ws.dir, `src/${sub}`)] : [ws.main && join(ws.dir, ws.main), join(ws.dir, 'src/index'), join(ws.dir, 'index')];
      for (const c of cands) { const f = c && tryFile(c); if (f) return { target: f, external: null }; }
      return { target: null, external: name };
    }
    if (/^[@~]\//.test(spec)) { // yaygın "@/" ve "~/" kısayolları
      const rest = spec.slice(2);
      for (const root of ['src', 'app', '']) { const f = tryFile(join(root, rest) ?? ''); if (f) return { target: f, external: null }; }
      return { target: null, external: null };
    }
    return { target: null, external: spec.startsWith('node:') ? null : name };
  }

  function resolvePy(from, imp) {
    const spec = imp.spec;
    const dots = spec.match(/^\.+/)?.[0].length || 0;
    const rest = spec.slice(dots).replace(/\./g, '/');
    const fromDir = posix.dirname(from) === '.' ? '' : posix.dirname(from);
    let roots;
    if (dots) { let d = fromDir; for (let i = 1; i < dots; i++) d = posix.dirname(d) === '.' ? '' : posix.dirname(d); roots = [d]; }
    else { roots = ['', 'src']; let d = fromDir; while (d) { roots.push(d); d = posix.dirname(d) === '.' ? '' : posix.dirname(d); } }
    const mod = (root, r) => { const b = join(root, r) ?? ''; for (const c of [`${b}.py`, `${b}/__init__.py`]) if (b && pathSet.has(c)) return c; return null; };
    for (const root of roots) {
      for (const n of imp.names || []) { const f = mod(root, rest ? `${rest}/${n}` : n); if (f && f !== from) return { target: f, external: null }; }
      if (rest) { const f = mod(root, rest); if (f && f !== from) return { target: f, external: null }; }
      else if (dots) { const f = pathSet.has(join(root, '__init__.py') ?? '') ? join(root, '__init__.py') : null; if (f && f !== from) return { target: f, external: null }; }
    }
    return { target: null, external: dots ? null : spec.split('.')[0] };
  }

  function resolveGo(spec) {
    if (goModule && (spec === goModule || spec.startsWith(`${goModule}/`))) {
      const dir = spec.slice(goModule.length).replace(/^\//, '');
      const files = goDirs.get(dir);
      if (files?.length) { const base = posix.basename(dir) + '.go'; return { target: files.find((f) => posix.basename(f) === base) || [...files].sort()[0], external: null }; }
      return { target: null, external: null };
    }
    return { target: null, external: spec.includes('.') ? spec.split('/').slice(0, 3).join('/') : null }; // stdlib'i dışarıda bırak
  }

  function resolveJava(spec) {
    let s = spec;
    while (s.includes('.')) { const p = javaFqcn.get(s); if (p) return { target: p, external: null }; s = s.slice(0, s.lastIndexOf('.')); }
    return { target: null, external: /^(java|javax|jdk|sun)\./.test(spec) ? null : spec.split('.').slice(0, 3).join('.') };
  }

  return function resolve(fromPath, lang, imp) {
    if (lang === 'javascript' || lang === 'typescript') return resolveJs(fromPath, imp.spec);
    if (lang === 'python') return resolvePy(fromPath, imp);
    if (lang === 'go') return resolveGo(imp.spec);
    if (lang === 'java') return resolveJava(imp.spec);
    return { target: null, external: null };
  };
}
